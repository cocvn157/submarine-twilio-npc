import fs from 'node:fs';
import http, { type IncomingMessage, type ServerResponse } from 'node:http';
import path from 'node:path';
import { URL } from 'node:url';
import { WebSocket, WebSocketServer } from 'ws';
import { buildRedactedHandoff, redactText } from '../shared/redaction.js';
import {
  getOpeningTransmission,
  handleDtmf,
  handleInterrupt,
  handleVoicePrompt,
} from '../shared/submarineEngine.js';
import { buildConversationRelayTwiml, buildHandoffTwiml } from '../shared/twiml.js';
import type {
  InboundCrMessage,
  OpsFeedEvent,
  OutboundCrMessage,
  RedactedHandoff,
} from '../shared/types.js';
import { CallStore } from './callStore.js';
import { streamNpcReply } from './llmAdapter.js';
import { validateTwilioSignature } from './twilioSignature.js';

export interface SubmarineServerOptions {
  publicUrl?: string;
  twilioAccountSid?: string;
  twilioAuthToken?: string;
  twilioPhoneNumber?: string;
  validateSignature?: boolean;
  recoveryDispatchNumber?: string;
  voice?: string;
  transcriptionProvider?: string;
  speechModel?: string;
  openaiApiKey?: string;
  openaiBaseUrl?: string;
  openaiModel?: string;
  tokenDelayMs?: number;
  staticDir?: string;
}

export interface SubmarineServerInstance {
  server: http.Server;
  store: CallStore;
  listen: (port?: number, host?: string) => Promise<{ port: number; baseUrl: string; wsUrl: string }>;
  close: () => Promise<void>;
}

const MIME_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ico': 'image/x-icon',
};

function readRequestBody(req: IncomingMessage, maxBytes = 256 * 1024): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    req.on('data', (chunk: Buffer) => {
      size += chunk.length;
      if (size > maxBytes) {
        reject(new Error('Request payload too large'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

function parseFormOrJson(raw: string, contentType = ''): Record<string, string> {
  const trimmed = raw.trim();
  if (!trimmed) return {};
  if (contentType.includes('application/json') || trimmed.startsWith('{')) {
    try {
      const parsed = JSON.parse(trimmed) as Record<string, unknown>;
      const flat: Record<string, string> = {};
      for (const [k, v] of Object.entries(parsed)) {
        flat[k] = typeof v === 'string' ? v : JSON.stringify(v);
      }
      return flat;
    } catch {
      return {};
    }
  }
  const params = new URLSearchParams(trimmed);
  const result: Record<string, string> = {};
  for (const [k, v] of params.entries()) {
    result[k] = v;
  }
  return result;
}

function sendJson(res: ServerResponse, statusCode: number, data: unknown): void {
  const body = JSON.stringify(data, null, 2);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

function sendXml(res: ServerResponse, statusCode: number, xml: string): void {
  res.writeHead(statusCode, {
    'Content-Type': 'text/xml; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(xml);
}

function deriveBaseUrl(req: IncomingMessage, publicUrl?: string): string {
  if (publicUrl && publicUrl.trim().length > 0) {
    return publicUrl.trim().replace(/\/+$/, '');
  }
  const protoHeader = req.headers['x-forwarded-proto'];
  const proto =
    typeof protoHeader === 'string' && protoHeader.length > 0
      ? protoHeader.split(',')[0].trim()
      : 'http';
  const host = req.headers['x-forwarded-host'] || req.headers.host || '127.0.0.1:8787';
  const hostStr = Array.isArray(host) ? host[0] : host;
  return `${proto}://${hostStr}`;
}

function toWsUrl(baseUrl: string, pathname: string): string {
  const parsed = new URL(baseUrl);
  parsed.protocol = parsed.protocol === 'https:' ? 'wss:' : 'ws:';
  parsed.pathname = pathname;
  parsed.search = '';
  return parsed.toString();
}

export function createSubmarineServer(options: SubmarineServerOptions = {}): SubmarineServerInstance {
  const store = new CallStore();
  const relayWss = new WebSocketServer({ noServer: true });
  const opsWss = new WebSocketServer({ noServer: true });
  const opsClients = new Map<WebSocket, { callSidFilter: string | null }>();

  const shouldValidateSig =
    Boolean(options.twilioAuthToken) && options.validateSignature !== false;

  const broadcastOps = (event: OpsFeedEvent) => {
    const serialized = JSON.stringify(event);
    for (const [client, meta] of opsClients.entries()) {
      if (client.readyState !== WebSocket.OPEN) continue;
      if (meta.callSidFilter && meta.callSidFilter !== event.callSid) continue;
      client.send(serialized);
    }
  };

  const sendRelayFrame = (ws: WebSocket, callSid: string, frame: OutboundCrMessage) => {
    if (ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify(frame));
    }
    // Log compact outbound summary (skip individual empty final token spam unless end or meaningful)
    if (frame.type === 'end' || frame.last || frame.token.length > 0) {
      const wf = store.recordWireFrame(
        callSid,
        'outbound',
        frame as unknown as Record<string, unknown>
      );
      broadcastOps({
        type: 'wire',
        callSid,
        timestamp: wf.timestamp,
        frame: wf,
      });
    }
  };

  opsWss.on('connection', (ws: WebSocket, req: IncomingMessage) => {
    const parsedUrl = new URL(req.url || '/ws/ops-feed', 'http://127.0.0.1');
    const callSidFilter = parsedUrl.searchParams.get('callSid');
    opsClients.set(ws, { callSidFilter });

    // Send immediate snapshot of targeted or latest call
    const target = callSidFilter ? store.get(callSidFilter) : store.getLatestRecord();
    if (target) {
      const snapshot: OpsFeedEvent = {
        type: 'snapshot',
        callSid: target.callSid,
        timestamp: new Date().toISOString(),
        state: target.state,
        handoff: target.handoff ?? undefined,
      };
      ws.send(JSON.stringify(snapshot));
    }

    ws.on('close', () => {
      opsClients.delete(ws);
    });
  });

  relayWss.on('connection', (ws: WebSocket) => {
    let callSid = `CA-LOCAL-${Date.now()}`;
    let activeAbortController: AbortController | null = null;
    let activeSpokenSoFar = '';
    let isStreaming = false;

    const cancelActiveStream = (): string => {
      const captured = activeSpokenSoFar.trim();
      if (activeAbortController && !activeAbortController.signal.aborted) {
        activeAbortController.abort();
      }
      activeAbortController = null;
      isStreaming = false;
      return captured;
    };

    const runNpcStream = async (
      text: string,
      userInput: string,
      extra?: {
        clueUnlocked?: SubmarineTelemetryClueId;
        dtmfDigit?: string;
        shouldEndCall?: boolean;
        handoff?: RedactedHandoff;
      }
    ) => {
      cancelActiveStream();
      const controller = new AbortController();
      activeAbortController = controller;
      activeSpokenSoFar = '';
      isStreaming = true;

      const record = store.createOrGet(callSid);

      try {
        for await (const token of streamNpcReply(text, record.state, userInput, controller.signal, {
          apiKey: options.openaiApiKey,
          baseUrl: options.openaiBaseUrl,
          model: options.openaiModel,
          tokenDelayMs: options.tokenDelayMs ?? 45,
        })) {
          if (controller.signal.aborted || ws.readyState !== WebSocket.OPEN) {
            return;
          }
          activeSpokenSoFar += token;
          sendRelayFrame(ws, callSid, { type: 'text', token, last: false });
        }

        if (controller.signal.aborted || ws.readyState !== WebSocket.OPEN) {
          return;
        }

        sendRelayFrame(ws, callSid, { type: 'text', token: '', last: true });
        isStreaming = false;

        const finalText = activeSpokenSoFar.trim() || text;
        const txEntry = store.appendTranscript(callSid, 'npc', finalText, {
          clueUnlocked: extra?.clueUnlocked,
          dtmfDigit: extra?.dtmfDigit,
        });
        broadcastOps({
          type: 'transcript',
          callSid,
          timestamp: txEntry.timestamp,
          entry: txEntry,
          state: store.get(callSid)?.state,
        });

        if (extra?.shouldEndCall && extra.handoff) {
          store.setHandoff(callSid, extra.handoff);
          broadcastOps({
            type: 'handoff',
            callSid,
            timestamp: new Date().toISOString(),
            state: store.get(callSid)?.state,
            handoff: extra.handoff,
          });
          sendRelayFrame(ws, callSid, {
            type: 'end',
            handoffData: JSON.stringify(extra.handoff),
          });
        }
      } finally {
        if (activeAbortController === controller) {
          activeAbortController = null;
          isStreaming = false;
        }
      }
    };

    ws.on('message', (rawData: Buffer | string) => {
      let msg: InboundCrMessage;
      try {
        msg = JSON.parse(rawData.toString()) as InboundCrMessage;
      } catch {
        return;
      }

      if (msg.type === 'setup') {
        callSid = msg.callSid || callSid;
        const record = store.createOrGet(callSid, {
          tenderPhone: msg.from || '+1-619-555-0148',
          crewBadge: msg.customParameters?.crewBadge || 'CREW-BADGE-4419',
          expeditionCode: msg.customParameters?.expeditionCode || 'EXP-K19-8842',
          radioCallsign: msg.customParameters?.radioCallsign || 'WCX-4192',
          scienceOfficerEmail: msg.customParameters?.email || 'h.lind@scripps-archive.org',
        });
        const wf = store.recordWireFrame(
          callSid,
          'inbound',
          msg as unknown as Record<string, unknown>
        );
        broadcastOps({ type: 'wire', callSid, timestamp: wf.timestamp, frame: wf });
        broadcastOps({
          type: 'telemetry',
          callSid,
          timestamp: new Date().toISOString(),
          state: record.state,
        });

        const opening = getOpeningTransmission(record.state);
        void runNpcStream(opening, 'Call connected — opening distress report');
        return;
      }

      const wf = store.recordWireFrame(callSid, 'inbound', msg as unknown as Record<string, unknown>);
      broadcastOps({ type: 'wire', callSid, timestamp: wf.timestamp, frame: wf });

      if (msg.type === 'interrupt') {
        const wasStreaming = isStreaming;
        const streamedBeforeAbort = cancelActiveStream();
        const interruptedText =
          msg.utteranceUntilInterrupt?.trim() ||
          streamedBeforeAbort ||
          'Dr. Henrik Lind interrupted mid-transmission';

        if (wasStreaming && ws.readyState === WebSocket.OPEN) {
          sendRelayFrame(ws, callSid, { type: 'text', token: '', last: true });
        }

        const record = store.createOrGet(callSid);
        const nextState = handleInterrupt(record.state, interruptedText);
        store.updateState(callSid, nextState);

        const interruptedEntry = store.appendTranscript(
          callSid,
          'npc',
          `${interruptedText} [BARGE-IN ABORTED]`,
          { interrupted: true }
        );
        const sysEntry = store.appendTranscript(
          callSid,
          'system',
          `AbortController cancelled active stream — Dr. Lind halted downward trim toward Echo-7 (barge-ins: ${nextState.bargeInCount})`
        );

        broadcastOps({
          type: 'interrupt',
          callSid,
          timestamp: new Date().toISOString(),
          state: nextState,
          interruptedText: redactText(interruptedText).text,
          entry: interruptedEntry,
        });
        broadcastOps({
          type: 'transcript',
          callSid,
          timestamp: sysEntry.timestamp,
          entry: sysEntry,
          state: nextState,
        });
        return;
      }

      if (msg.type === 'dtmf') {
        cancelActiveStream();
        const record = store.createOrGet(callSid);
        const digit = String(msg.digit ?? '').trim();

        const opEntry = store.appendTranscript(
          callSid,
          'operator',
          `DTMF relay [${digit}] transmitted on acoustic carrier`,
          { dtmfDigit: digit }
        );
        broadcastOps({
          type: 'transcript',
          callSid,
          timestamp: opEntry.timestamp,
          entry: opEntry,
          state: record.state,
        });

        const result = handleDtmf(record.state, digit, record.transcript, record.rawIdentity);
        store.updateState(callSid, result.state);
        if (result.handoff) {
          store.setHandoff(callSid, result.handoff);
        }

        broadcastOps({
          type: 'telemetry',
          callSid,
          timestamp: new Date().toISOString(),
          state: result.state,
        });

        void runNpcStream(result.replyText, `DTMF ${digit}`, {
          clueUnlocked: result.clueUnlocked,
          dtmfDigit: digit,
          shouldEndCall: result.shouldEndCall,
          handoff: result.handoff,
        });
        return;
      }

      if (msg.type === 'prompt') {
        cancelActiveStream();
        const record = store.createOrGet(callSid);
        const voicePrompt = String(msg.voicePrompt ?? '').trim();
        if (!voicePrompt) return;

        const opEntry = store.appendTranscript(callSid, 'operator', voicePrompt);
        broadcastOps({
          type: 'transcript',
          callSid,
          timestamp: opEntry.timestamp,
          entry: opEntry,
          state: record.state,
        });

        const result = handleVoicePrompt(
          record.state,
          voicePrompt,
          record.transcript,
          record.rawIdentity
        );
        store.updateState(callSid, result.state);
        if (result.handoff) {
          store.setHandoff(callSid, result.handoff);
        }

        broadcastOps({
          type: 'telemetry',
          callSid,
          timestamp: new Date().toISOString(),
          state: result.state,
        });

        void runNpcStream(result.replyText, voicePrompt, {
          clueUnlocked: result.clueUnlocked,
          shouldEndCall: result.shouldEndCall,
          handoff: result.handoff,
        });
      }
    });

    ws.on('close', () => {
      cancelActiveStream();
      store.markInactive(callSid);
    });
  });

  const server = http.createServer(async (req: IncomingMessage, res: ServerResponse) => {
    const method = (req.method || 'GET').toUpperCase();
    const parsedUrl = new URL(req.url || '/', 'http://127.0.0.1');
    const pathname = parsedUrl.pathname;

    // Basic CORS for local dev / API inspection
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, X-Twilio-Signature');

    if (method === 'OPTIONS') {
      res.writeHead(204);
      res.end();
      return;
    }

    try {
      // 1. Health Check
      if (method === 'GET' && pathname === '/health') {
        sendJson(res, 200, {
          ok: true,
          service: 'submarine-1962-conversation-relay',
          vessel: 'Trieste-IV',
          scenario: 'submarine-1962',
          timestamp: new Date().toISOString(),
          activeCalls: store.getActiveCount(),
          totalCalls: store.getTotalCount(),
          signatureValidationEnabled: shouldValidateSig,
          version: '1.0.0',
        });
        return;
      }

      // 2. TwiML Endpoint (GET & POST /twiml)
      if ((method === 'GET' || method === 'POST') && pathname === '/twiml') {
        const rawBody = method === 'POST' ? await readRequestBody(req) : '';
        const params =
          method === 'POST' ? parseFormOrJson(rawBody, req.headers['content-type'] || '') : {};

        const baseUrl = deriveBaseUrl(req, options.publicUrl);
        const fullUrl = `${baseUrl}${req.url || '/twiml'}`;

        if (shouldValidateSig && options.twilioAuthToken) {
          const sigHeader = req.headers['x-twilio-signature'];
          const sig = Array.isArray(sigHeader) ? sigHeader[0] : sigHeader;
          const valid = validateTwilioSignature(
            options.twilioAuthToken,
            fullUrl,
            method === 'POST' ? params : {},
            sig
          );
          if (!valid) {
            sendJson(res, 403, {
              ok: false,
              error: 'Invalid or missing X-Twilio-Signature header',
            });
            return;
          }
        }

        const wsUrl = toWsUrl(baseUrl, '/ws/conversation-relay');
        const handoffActionUrl = `${baseUrl}/handoff`;
        const xml = buildConversationRelayTwiml({
          wsUrl,
          handoffActionUrl,
          voice: options.voice,
          transcriptionProvider: options.transcriptionProvider,
          speechModel: options.speechModel,
        });
        sendXml(res, 200, xml);
        return;
      }

      // 3. Twilio <Connect action="/handoff"> Callback
      if (method === 'POST' && pathname === '/handoff') {
        const rawBody = await readRequestBody(req);
        const params = parseFormOrJson(rawBody, req.headers['content-type'] || '');
        const baseUrl = deriveBaseUrl(req, options.publicUrl);
        const fullUrl = `${baseUrl}${req.url || '/handoff'}`;

        if (shouldValidateSig && options.twilioAuthToken) {
          const sigHeader = req.headers['x-twilio-signature'];
          const sig = Array.isArray(sigHeader) ? sigHeader[0] : sigHeader;
          const valid = validateTwilioSignature(options.twilioAuthToken, fullUrl, params, sig);
          if (!valid) {
            sendJson(res, 403, {
              ok: false,
              error: 'Invalid or missing X-Twilio-Signature header',
            });
            return;
          }
        }

        const callSid = params.CallSid || params.callSid || `CA-HANDOFF-${Date.now()}`;
        const record = store.createOrGet(callSid);
        let handoff = store.getHandoff(callSid);

        if (!handoff && params.HandoffData) {
          try {
            const parsed = JSON.parse(params.HandoffData) as RedactedHandoff;
            if (parsed && parsed.redactionHash && parsed.ending) {
              handoff = parsed;
              store.setHandoff(callSid, handoff);
            }
          } catch {
            // Fall through and synthesize redacted handoff from store state
          }
        }

        if (!handoff) {
          handoff = buildRedactedHandoff(record.state, record.transcript, record.rawIdentity);
          store.setHandoff(callSid, handoff);
        }

        const xml = buildHandoffTwiml({
          ending: handoff.ending,
          redactionHash: handoff.redactionHash,
          recoveryDispatchNumber: options.recoveryDispatchNumber,
        });
        sendXml(res, 200, xml);
        return;
      }

      // 4. List Calls
      if (method === 'GET' && pathname === '/api/calls') {
        sendJson(res, 200, {
          ok: true,
          calls: store.listSummaries(),
        });
        return;
      }

      // 5. Get Redacted Handoff by CallSid
      if (method === 'GET' && pathname.startsWith('/api/handoff/')) {
        const callSid = decodeURIComponent(pathname.slice('/api/handoff/'.length));
        const handoff = store.getHandoff(callSid);
        if (!handoff) {
          sendJson(res, 404, {
            ok: false,
            error: `No redacted handoff found for callSid "${callSid}"`,
          });
          return;
        }
        sendJson(res, 200, {
          ok: true,
          callSid,
          handoff,
        });
        return;
      }

      // 6. Optional Outbound Twilio Call Trigger
      if (method === 'POST' && pathname === '/api/outbound-call') {
        const rawBody = await readRequestBody(req);
        const params = parseFormOrJson(rawBody, req.headers['content-type'] || '');
        const to = (params.to || params.To || '').trim();
        if (!/^\+[1-9]\d{7,14}$/.test(to)) {
          sendJson(res, 400, {
            ok: false,
            error: 'Destination phone number "to" must be valid E.164 format (e.g. +16195550199).',
          });
          return;
        }

        const baseUrl = deriveBaseUrl(req, options.publicUrl);
        const twimlUrl = `${baseUrl}/twiml`;

        if (!options.twilioAccountSid || !options.twilioAuthToken || !options.twilioPhoneNumber) {
          sendJson(res, 503, {
            ok: false,
            dryRun: true,
            message:
              'Twilio outbound credentials are not configured. Set TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN, and TWILIO_PHONE_NUMBER or test live via WebSocket /ws/conversation-relay.',
            twimlUrl,
            redactedTo: redactText(to).text,
          });
          return;
        }

        const auth = Buffer.from(
          `${options.twilioAccountSid}:${options.twilioAuthToken}`,
          'utf8'
        ).toString('base64');
        const form = new URLSearchParams({
          To: to,
          From: options.twilioPhoneNumber,
          Url: twimlUrl,
        });

        const twilioRes = await fetch(
          `https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(options.twilioAccountSid)}/Calls.json`,
          {
            method: 'POST',
            headers: {
              Authorization: `Basic ${auth}`,
              'Content-Type': 'application/x-www-form-urlencoded',
            },
            body: form.toString(),
          }
        );

        const twilioJson = (await twilioRes.json()) as Record<string, unknown>;
        if (!twilioRes.ok) {
          sendJson(res, twilioRes.status, {
            ok: false,
            error: String(twilioJson.message || 'Twilio Calls API rejected outbound request'),
          });
          return;
        }

        sendJson(res, 201, {
          ok: true,
          callSid: twilioJson.sid,
          status: twilioJson.status,
          twimlUrl,
        });
        return;
      }

      // 7. Static Frontend Assets (dist/web)
      if (method === 'GET' && options.staticDir && fs.existsSync(options.staticDir)) {
        const cleanPath = pathname === '/' ? '/index.html' : pathname;
        const resolved = path.resolve(options.staticDir, `.${cleanPath}`);
        const root = path.resolve(options.staticDir);
        if (resolved.startsWith(root) && fs.existsSync(resolved) && fs.statSync(resolved).isFile()) {
          const ext = path.extname(resolved).toLowerCase();
          res.writeHead(200, {
            'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
          });
          fs.createReadStream(resolved).pipe(res);
          return;
        }
        const indexPath = path.join(root, 'index.html');
        if (fs.existsSync(indexPath) && !pathname.startsWith('/api/')) {
          res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
          fs.createReadStream(indexPath).pipe(res);
          return;
        }
      }

      sendJson(res, 404, { ok: false, error: `Route not found: ${method} ${pathname}` });
    } catch (err) {
      sendJson(res, 500, {
        ok: false,
        error: err instanceof Error ? err.message : 'Internal server error',
      });
    }
  });

  server.on('upgrade', (req, socket, head) => {
    const parsedUrl = new URL(req.url || '/', 'http://127.0.0.1');
    if (parsedUrl.pathname === '/ws/conversation-relay') {
      relayWss.handleUpgrade(req, socket, head, (ws) => {
        relayWss.emit('connection', ws, req);
      });
      return;
    }
    if (parsedUrl.pathname === '/ws/ops-feed') {
      opsWss.handleUpgrade(req, socket, head, (ws) => {
        opsWss.emit('connection', ws, req);
      });
      return;
    }
    socket.write('HTTP/1.1 404 Not Found\r\n\r\n');
    socket.destroy();
  });

  return {
    server,
    store,
    listen(port = 8787, host = '127.0.0.1') {
      return new Promise((resolve, reject) => {
        server.once('error', reject);
        server.listen(port, host, () => {
          server.removeListener('error', reject);
          const addr = server.address();
          const boundPort = typeof addr === 'object' && addr ? addr.port : port;
          const baseUrl = `http://${host}:${boundPort}`;
          const wsUrl = `ws://${host}:${boundPort}/ws/conversation-relay`;
          resolve({ port: boundPort, baseUrl, wsUrl });
        });
      });
    },
    close() {
      return new Promise((resolve) => {
        for (const client of relayWss.clients) {
          client.terminate();
        }
        for (const client of opsWss.clients) {
          client.terminate();
        }
        relayWss.close();
        opsWss.close();
        server.close(() => resolve());
      });
    },
  };
}

type SubmarineTelemetryClueId = import('../shared/types.js').ClueId;
