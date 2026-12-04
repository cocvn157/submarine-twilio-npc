import { afterEach, describe, expect, it } from 'vitest';
import { WebSocket } from 'ws';
import { createSubmarineServer, type SubmarineServerInstance } from '../src/server/app.js';
import { computeTwilioSignature } from '../src/server/twilioSignature.js';
import type { OpsFeedEvent, OutboundCrMessage, RedactedHandoff } from '../src/shared/types.js';

function openWs(url: string): Promise<WebSocket> {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url);
    ws.once('open', () => resolve(ws));
    ws.once('error', reject);
  });
}

function collectTurn(ws: WebSocket, timeoutMs = 5000): Promise<{ text: string; tokens: number; end?: RedactedHandoff }> {
  return new Promise((resolve, reject) => {
    let text = '';
    let tokens = 0;
    let end: RedactedHandoff | undefined;
    let finishedText = false;

    const timer = setTimeout(() => {
      cleanup();
      reject(new Error(`Timed out collecting ConversationRelay turn. Partial: "${text}"`));
    }, timeoutMs);

    const onMessage = (raw: Buffer | string) => {
      const msg = JSON.parse(raw.toString()) as OutboundCrMessage;
      if (msg.type === 'text') {
        if (msg.token) {
          text += msg.token;
          tokens += 1;
        }
        if (msg.last) {
          finishedText = true;
          // Give brief window for trailing `end` frame if call ended
          setTimeout(() => {
            if (!end) {
              cleanup();
              resolve({ text, tokens });
            }
          }, 40);
        }
      } else if (msg.type === 'end') {
        end = JSON.parse(msg.handoffData) as RedactedHandoff;
        if (finishedText) {
          cleanup();
          resolve({ text, tokens, end });
        }
      }
    };

    const cleanup = () => {
      clearTimeout(timer);
      ws.off('message', onMessage);
    };

    ws.on('message', onMessage);
  });
}

describe('Live loopback HTTP + WebSocket Twilio ConversationRelay server integration', () => {
  const servers: SubmarineServerInstance[] = [];

  afterEach(async () => {
    while (servers.length > 0) {
      const srv = servers.pop();
      if (srv) await srv.close();
    }
  });

  async function boot(opts: Parameters<typeof createSubmarineServer>[0] = {}) {
    const instance = createSubmarineServer({ tokenDelayMs: 6, ...opts });
    servers.push(instance);
    const info = await instance.listen(0, '127.0.0.1');
    return { instance, ...info };
  }

  it('GET /health returns 200 with service metadata', async () => {
    const { baseUrl } = await boot();
    const res = await fetch(`${baseUrl}/health`);
    expect(res.status).toBe(200);
    const body = (await res.json()) as Record<string, unknown>;
    expect(body.ok).toBe(true);
    expect(body.scenario).toBe('submarine-1962');
    expect(body.vessel).toBe('Trieste-IV');
  });

  it('GET /twiml returns valid ConversationRelay XML pointing to live WS', async () => {
    const { baseUrl, port } = await boot();
    const res = await fetch(`${baseUrl}/twiml`);
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toContain('text/xml');
    const xml = await res.text();
    expect(xml).toContain(`ws://127.0.0.1:${port}/ws/conversation-relay`);
    expect(xml).toContain(`action="http://127.0.0.1:${port}/handoff"`);
    expect(xml).toContain('dtmfDetection="true"');
    expect(xml).toContain('interruptible="true"');
  });

  it('POST /twiml returns valid ConversationRelay XML for form-encoded Twilio webhook', async () => {
    const { baseUrl } = await boot();
    const res = await fetch(`${baseUrl}/twiml`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: 'CallSid=CA-POST-1&From=%2B16195550148&To=%2B16195550199',
    });
    expect(res.status).toBe(200);
    const xml = await res.text();
    expect(xml).toContain('<ConversationRelay');
  });

  it('POST /twiml enforces HMAC-SHA1 X-Twilio-Signature when TWILIO_AUTH_TOKEN is configured', async () => {
    const authToken = 'live-test-hmac-secret';
    const { baseUrl } = await boot({ twilioAuthToken: authToken, validateSignature: true });
    const url = `${baseUrl}/twiml`;
    const params = { CallSid: 'CA-SIG-1', From: '+16195550148', To: '+16195550199' };
    const body = new URLSearchParams(params).toString();

    // Missing signature -> 403
    const missingRes = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body,
    });
    expect(missingRes.status).toBe(403);

    // Forged signature -> 403
    const badRes = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        'X-Twilio-Signature': 'forged-invalid-signature',
      },
      body,
    });
    expect(badRes.status).toBe(403);

    // Valid signature -> 200
    const goodSig = computeTwilioSignature(authToken, url, params);
    const okRes = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        'X-Twilio-Signature': goodSig,
      },
      body,
    });
    expect(okRes.status).toBe(200);
    expect(await okRes.text()).toContain('<ConversationRelay');
  });

  it('GET /twiml enforces HMAC-SHA1 signature when TWILIO_AUTH_TOKEN is set', async () => {
    const authToken = 'get-sig-secret';
    const { baseUrl } = await boot({ twilioAuthToken: authToken, validateSignature: true });
    const url = `${baseUrl}/twiml`;

    const res403 = await fetch(url);
    expect(res403.status).toBe(403);

    const goodSig = computeTwilioSignature(authToken, url, {});
    const res200 = await fetch(url, { headers: { 'X-Twilio-Signature': goodSig } });
    expect(res200.status).toBe(200);
  });

  it('POST /handoff returns <Say> + <Dial> TwiML and persists redacted handoff', async () => {
    const { baseUrl } = await boot({ recoveryDispatchNumber: '+16195550177' });
    const res = await fetch(`${baseUrl}/handoff`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: 'CallSid=CA-HANDOFF-CALLBACK',
    });
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toContain('text/xml');
    const xml = await res.text();
    expect(xml).toContain('<Say');
    expect(xml).toContain('<Dial timeout="20">+16195550177</Dial>');

    const apiRes = await fetch(`${baseUrl}/api/handoff/CA-HANDOFF-CALLBACK`);
    expect(apiRes.status).toBe(200);
    const json = (await apiRes.json()) as { ok: boolean; handoff: RedactedHandoff };
    expect(json.ok).toBe(true);
    expect(json.handoff.redactionHash).toMatch(/^[0-9a-f]{16}$/);
  });

  it('GET /api/handoff/:callSid returns 404 when no handoff exists yet', async () => {
    const { baseUrl } = await boot();
    const res = await fetch(`${baseUrl}/api/handoff/CA-NONEXISTENT`);
    expect(res.status).toBe(404);
  });

  it('POST /api/outbound-call validates E.164 format and returns 503 dry-run without Twilio creds', async () => {
    const { baseUrl } = await boot();

    const bad = await fetch(`${baseUrl}/api/outbound-call`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ to: 'not-a-phone' }),
    });
    expect(bad.status).toBe(400);

    const dry = await fetch(`${baseUrl}/api/outbound-call`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ to: '+16195550148' }),
    });
    expect(dry.status).toBe(503);
    const body = (await dry.json()) as { dryRun: boolean; redactedTo: string };
    expect(body.dryRun).toBe(true);
    expect(body.redactedTo).toBe('[REDACTED_PHONE]');
  });

  it('returns 404 on unknown HTTP route and handles OPTIONS CORS preflight', async () => {
    const { baseUrl } = await boot();
    const res404 = await fetch(`${baseUrl}/api/unknown-route`);
    expect(res404.status).toBe(404);

    const opt = await fetch(`${baseUrl}/health`, { method: 'OPTIONS' });
    expect(opt.status).toBe(204);
  });

  it('WS /ws/conversation-relay setup streams Dr. Lind opening distress transmission token-by-token', async () => {
    const { wsUrl } = await boot({ tokenDelayMs: 4 });
    const ws = await openWs(wsUrl);
    try {
      const turnPromise = collectTurn(ws);
      ws.send(JSON.stringify({ type: 'setup', callSid: 'CA-WS-SETUP', from: '+1-619-555-0148' }));
      const turn = await turnPromise;
      expect(turn.tokens).toBeGreaterThan(5);
      expect(turn.text).toContain('Trieste-IV');
      expect(turn.text).toContain('6400 meters');
      expect(turn.text).toContain('Echo-7');
    } finally {
      ws.close();
    }
  });

  it('WS /ws/conversation-relay real AbortController mid-sentence barge-in cancels active stream immediately and notifies /ws/ops-feed', async () => {
    const { wsUrl, baseUrl } = await boot({ tokenDelayMs: 65 });
    const opsWs = await openWs(`${baseUrl.replace('http:', 'ws:')}/ws/ops-feed?callSid=CA-WS-BARGE`);
    const relayWs = await openWs(wsUrl);

    const opsEvents: OpsFeedEvent[] = [];
    opsWs.on('message', (raw) => {
      opsEvents.push(JSON.parse(raw.toString()) as OpsFeedEvent);
    });

    try {
      const receivedTokens: string[] = [];
      let interrupted = false;

      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('Barge-in timeout')), 5000);
        relayWs.on('message', (raw) => {
          const msg = JSON.parse(raw.toString()) as OutboundCrMessage;
          if (msg.type === 'text') {
            if (msg.token) {
              receivedTokens.push(msg.token);
              if (receivedTokens.length === 3 && !interrupted) {
                interrupted = true;
                relayWs.send(
                  JSON.stringify({
                    type: 'interrupt',
                    utteranceUntilInterrupt: receivedTokens.join(''),
                    durationUntilInterruptMs: 210,
                  })
                );
              }
            }
            if (msg.last && interrupted) {
              clearTimeout(timer);
              setTimeout(resolve, 180);
            }
          }
        });

        relayWs.send(JSON.stringify({ type: 'setup', callSid: 'CA-WS-BARGE' }));
      });

      // Because AbortController aborted mid-sentence, total tokens must be far fewer than full opening (~24 tokens)
      expect(receivedTokens.length).toBeLessThan(10);
      const interruptEvt = opsEvents.find((e) => e.type === 'interrupt');
      expect(interruptEvt).toBeDefined();
      expect(interruptEvt?.state?.bargeInCount).toBe(1);
      expect(interruptEvt?.state?.descentHalted).toBe(true);
    } finally {
      relayWs.close();
      opsWs.close();
    }
  });

  it('WS full rescue walkthrough (barge-in -> DTMF 1 -> 2 -> 3 x3 -> 9) ends with SURFACED_VENT_AVOIDED & redacted /api/handoff', async () => {
    const { wsUrl, baseUrl } = await boot({ tokenDelayMs: 4 });
    const ws = await openWs(wsUrl);
    const sid = 'CA-FULL-BEST';

    try {
      const openP = collectTurn(ws);
      ws.send(
        JSON.stringify({
          type: 'setup',
          callSid: sid,
          from: '+1-619-555-0148',
          customParameters: {
            crewBadge: 'CREW-BADGE-4419',
            expeditionCode: 'EXP-K19-8842',
            radioCallsign: 'WCX-4192',
            email: 'h.lind@scripps-archive.org',
          },
        })
      );
      await openP;

      // DTMF 1: Ballast release
      const t1P = collectTurn(ws);
      ws.send(JSON.stringify({ type: 'dtmf', digit: '1' }));
      const t1 = await t1P;
      expect(t1.text).toContain('420 meters per turn');

      // DTMF 2: CO2 scrubber
      const t2P = collectTurn(ws);
      ws.send(JSON.stringify({ type: 'dtmf', digit: '2' }));
      const t2 = await t2P;
      expect(t2.text).toContain('0.6 percent');

      // DTMF 3 x3: Expose all 3 hydrophone contradictions
      for (const expectedWord of ['180 degrees', 'volcanic fissure', '8.087 kilohertz']) {
        const p = collectTurn(ws);
        ws.send(JSON.stringify({ type: 'dtmf', digit: '3' }));
        const res = await p;
        expect(res.text).toContain(expectedWord);
      }

      // DTMF 9: Lock surface recovery beacon -> { type: "end", handoffData }
      const endP = collectTurn(ws);
      ws.send(JSON.stringify({ type: 'dtmf', digit: '9' }));
      const endRes = await endP;
      expect(endRes.end).toBeDefined();
      expect(endRes.end?.ending).toBe('SURFACED_VENT_AVOIDED');
      expect(endRes.end?.finalDepthMeters).toBe(0);
      expect(endRes.end?.finalPressureAtm).toBe(1);
      expect(endRes.end?.cluesVerified).toBe(3);

      // Verify /api/handoff/:callSid returns exact matching redacted payload with zero raw PII
      const apiRes = await fetch(`${baseUrl}/api/handoff/${sid}`);
      expect(apiRes.status).toBe(200);
      const apiBody = (await apiRes.json()) as { handoff: RedactedHandoff };
      expect(apiBody.handoff.redactionHash).toBe(endRes.end?.redactionHash);
      const rawJson = JSON.stringify(apiBody);
      expect(rawJson).not.toContain('619-555-0148');
      expect(rawJson).not.toContain('CREW-BADGE-4419');
      expect(rawJson).not.toContain('EXP-K19-8842');
      expect(rawJson).not.toContain('WCX-4192');
      expect(rawJson).not.toContain('scripps-archive.org');
    } finally {
      ws.close();
    }
  });

  it('WS partial rescue walkthrough (DTMF 1 -> 2 -> 9) ends with SURFACED_MYSTERY_UNSOLVED', async () => {
    const { wsUrl } = await boot({ tokenDelayMs: 4 });
    const ws = await openWs(wsUrl);
    try {
      const openP = collectTurn(ws);
      ws.send(JSON.stringify({ type: 'setup', callSid: 'CA-PARTIAL-WS' }));
      await openP;

      const t1 = collectTurn(ws);
      ws.send(JSON.stringify({ type: 'dtmf', digit: '1' }));
      await t1;

      const t2 = collectTurn(ws);
      ws.send(JSON.stringify({ type: 'dtmf', digit: '2' }));
      await t2;

      const t9 = collectTurn(ws);
      ws.send(JSON.stringify({ type: 'dtmf', digit: '9' }));
      const end = await t9;

      expect(end.end?.ending).toBe('SURFACED_MYSTERY_UNSOLVED');
      expect(end.end?.finalDepthMeters).toBe(0);
      expect(end.end?.cluesVerified).toBe(0);
    } finally {
      ws.close();
    }
  });

  it('WS premature DTMF 9 ends deterministically with ABYSSAL_LOSS', async () => {
    const { wsUrl } = await boot({ tokenDelayMs: 4 });
    const ws = await openWs(wsUrl);
    try {
      const openP = collectTurn(ws);
      ws.send(JSON.stringify({ type: 'setup', callSid: 'CA-LOSS-WS' }));
      await openP;

      const t9 = collectTurn(ws);
      ws.send(JSON.stringify({ type: 'dtmf', digit: '9' }));
      const end = await t9;

      expect(end.end?.ending).toBe('ABYSSAL_LOSS');
      expect(end.end?.redactionHash).toMatch(/^[0-9a-f]{16}$/);
    } finally {
      ws.close();
    }
  });

  it('WS voice prompt unlocks hydrophone clues and streams NPC responses', async () => {
    const { wsUrl } = await boot({ tokenDelayMs: 4 });
    const ws = await openWs(wsUrl);
    try {
      const openP = collectTurn(ws);
      ws.send(JSON.stringify({ type: 'setup', callSid: 'CA-PROMPT-WS' }));
      await openP;

      const p1 = collectTurn(ws);
      ws.send(
        JSON.stringify({
          type: 'prompt',
          voicePrompt: 'Check the thermal vent thermistor and Doppler plume beneath Echo-7',
          lang: 'en-US',
          last: true,
        })
      );
      const r1 = await p1;
      expect(r1.text).toContain('4.8 degrees Celsius');

      const p2 = collectTurn(ws);
      ws.send(
        JSON.stringify({
          type: 'prompt',
          voicePrompt: 'Compare the 8.087 kHz Glomar Horizon recovery tether clock',
          lang: 'en-US',
          last: true,
        })
      );
      const r2 = await p2;
      expect(r2.text).toContain('8.087 kilohertz');
    } finally {
      ws.close();
    }
  });

  it('WS handles unmapped DTMF digit gracefully without disconnecting', async () => {
    const { wsUrl } = await boot({ tokenDelayMs: 4 });
    const ws = await openWs(wsUrl);
    try {
      const openP = collectTurn(ws);
      ws.send(JSON.stringify({ type: 'setup', callSid: 'CA-BAD-DTMF' }));
      await openP;

      const p = collectTurn(ws);
      ws.send(JSON.stringify({ type: 'dtmf', digit: '6' }));
      const res = await p;
      expect(res.text).toContain('Relay 6 is unassigned');
    } finally {
      ws.close();
    }
  });

  it('WS /ws/ops-feed broadcasts redacted wire frames, telemetry updates, and snapshot to late subscribers', async () => {
    const { wsUrl, baseUrl } = await boot({ tokenDelayMs: 4 });
    const sid = 'CA-OPS-FEED';
    const opsWs = await openWs(`${baseUrl.replace('http:', 'ws:')}/ws/ops-feed?callSid=${sid}`);
    const relayWs = await openWs(wsUrl);

    const events: OpsFeedEvent[] = [];
    opsWs.on('message', (raw) => {
      events.push(JSON.parse(raw.toString()) as OpsFeedEvent);
    });

    try {
      const openP = collectTurn(relayWs);
      relayWs.send(
        JSON.stringify({
          type: 'setup',
          callSid: sid,
          from: '+1-619-555-0148',
          customParameters: { crewBadge: 'CREW-BADGE-4419' },
        })
      );
      await openP;

      const t1 = collectTurn(relayWs);
      relayWs.send(JSON.stringify({ type: 'dtmf', digit: '1' }));
      await t1;

      // Ensure ops feed received wire frames & telemetry with ZERO raw PII
      const dump = JSON.stringify(events);
      expect(dump).not.toContain('619-555-0148');
      expect(dump).not.toContain('CREW-BADGE-4419');
      expect(events.some((e) => e.type === 'wire')).toBe(true);
      expect(events.some((e) => e.type === 'telemetry' && e.state?.ballastReleased)).toBe(true);

      // Late subscriber receives immediate snapshot (attach listener before open to avoid race)
      const lateWs = new WebSocket(`${baseUrl.replace('http:', 'ws:')}/ws/ops-feed?callSid=${sid}`);
      const snap = await new Promise<OpsFeedEvent>((resolve, reject) => {
        const t = setTimeout(() => reject(new Error('No snapshot')), 2000);
        lateWs.once('error', (err) => {
          clearTimeout(t);
          reject(err);
        });
        lateWs.once('message', (raw) => {
          clearTimeout(t);
          resolve(JSON.parse(raw.toString()) as OpsFeedEvent);
        });
      });
      expect(snap.type).toBe('snapshot');
      expect(snap.state?.ballastReleased).toBe(true);
      lateWs.close();
    } finally {
      relayWs.close();
      opsWs.close();
    }
  });

  it('GET /api/calls lists recorded calls with redacted summaries', async () => {
    const { wsUrl, baseUrl } = await boot({ tokenDelayMs: 4 });
    const ws = await openWs(wsUrl);
    try {
      const openP = collectTurn(ws);
      ws.send(JSON.stringify({ type: 'setup', callSid: 'CA-LIST-1', from: '+1-619-555-0148' }));
      await openP;

      const res = await fetch(`${baseUrl}/api/calls`);
      expect(res.status).toBe(200);
      const body = (await res.json()) as { ok: boolean; calls: Array<{ callSid: string; depthMeters: number }> };
      expect(body.ok).toBe(true);
      expect(body.calls.some((c) => c.callSid === 'CA-LIST-1' && c.depthMeters === 6400)).toBe(
        true
      );
      expect(JSON.stringify(body)).not.toContain('619-555-0148');
    } finally {
      ws.close();
    }
  });

  it('rejects unknown WebSocket upgrade path with non-101 error', async () => {
    const { baseUrl } = await boot();
    await expect(openWs(`${baseUrl.replace('http:', 'ws:')}/ws/invalid-path`)).rejects.toThrow();
  });

  it('POST /handoff enforces HMAC-SHA1 X-Twilio-Signature when TWILIO_AUTH_TOKEN is configured', async () => {
    const authToken = 'handoff-hmac-secret';
    const { baseUrl } = await boot({ twilioAuthToken: authToken, validateSignature: true });
    const url = `${baseUrl}/handoff`;
    const params = { CallSid: 'CA-HO-SIG' };
    const body = new URLSearchParams(params).toString();

    const rejected = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body,
    });
    expect(rejected.status).toBe(403);

    const validSig = computeTwilioSignature(authToken, url, params);
    const accepted = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        'X-Twilio-Signature': validSig,
      },
      body,
    });
    expect(accepted.status).toBe(200);
    expect(await accepted.text()).toContain('<Dial timeout="20">');
  });

  it('POST /handoff stores incoming HandoffData JSON and exposes it via GET /api/handoff/:callSid', async () => {
    const { baseUrl } = await boot();
    const incomingHandoff: RedactedHandoff = {
      schemaVersion: '1.0',
      scenario: 'submarine-1962',
      callSid: 'CA-HO-JSON',
      vessel: 'Trieste-IV',
      pilot: 'Dr. Henrik Lind',
      trenchStation: 'Kermadec Trench K-19',
      completedAt: '1962-10-18T02:30:00Z',
      ending: 'SURFACED_VENT_AVOIDED',
      endingSummary: 'Trieste-IV surfaced safely at 0 m.',
      finalDepthMeters: 0,
      finalPressureAtm: 1,
      finalCo2Percent: 0.6,
      hullIntegrityPct: 96,
      ballastReleased: true,
      scrubberEngaged: true,
      bargeInCount: 1,
      cluesVerified: 3,
      verifiedClueIds: ['CLUE-01', 'CLUE-02', 'CLUE-03'],
      echo7Exposed: true,
      recoveryDispatchSummary: 'Oceanographic dispatch sealed.',
      redactedContact: {
        tenderPhone: '[REDACTED_PHONE]',
        crewBadge: '[REDACTED_BADGE]',
        expeditionCode: '[REDACTED_EXPEDITION_ID]',
        radioCallsign: '[REDACTED_CALLSIGN]',
        scienceOfficerEmail: '[REDACTED_EMAIL]',
      },
      redactionCounts: { PHONE: 1 },
      redactionHash: '0123456789abcdef',
      transcriptExcerpt: [],
    };

    const form = new URLSearchParams({
      CallSid: 'CA-HO-JSON',
      HandoffData: JSON.stringify(incomingHandoff),
    }).toString();

    const res = await fetch(`${baseUrl}/handoff`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: form,
    });
    expect(res.status).toBe(200);
    const xml = await res.text();
    expect(xml).toContain('0123456789abcdef');

    const getRes = await fetch(`${baseUrl}/api/handoff/CA-HO-JSON`);
    expect(getRes.status).toBe(200);
    const json = (await getRes.json()) as { handoff: RedactedHandoff };
    expect(json.handoff.redactionHash).toBe('0123456789abcdef');
    expect(json.handoff.ending).toBe('SURFACED_VENT_AVOIDED');
  });

  it('WS sending DTMF mid-speech aborts active stream via AbortController and immediately streams DTMF reply', async () => {
    const { wsUrl } = await boot({ tokenDelayMs: 60 });
    const ws = await openWs(wsUrl);
    try {
      let sawOpeningToken = false;
      const dtmfReplyPromise = new Promise<string>((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('DTMF preemption timeout')), 5000);
        let collectedAfterDtmf = '';
        let dtmfSent = false;

        ws.on('message', (raw) => {
          const msg = JSON.parse(raw.toString()) as OutboundCrMessage;
          if (msg.type === 'text') {
            if (!dtmfSent && msg.token) {
              sawOpeningToken = true;
              dtmfSent = true;
              ws.send(JSON.stringify({ type: 'dtmf', digit: '1' }));
              return;
            }
            if (dtmfSent) {
              if (msg.token) collectedAfterDtmf += msg.token;
              if (msg.last && collectedAfterDtmf.includes('ballast')) {
                clearTimeout(timer);
                resolve(collectedAfterDtmf);
              }
            }
          }
        });
      });

      ws.send(JSON.stringify({ type: 'setup', callSid: 'CA-PREEMPT-DTMF' }));
      const reply = await dtmfReplyPromise;
      expect(sawOpeningToken).toBe(true);
      expect(reply).toContain('420 meters per turn');
    } finally {
      ws.close();
    }
  });
});
