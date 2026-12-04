import { useCallback, useEffect, useRef, useState } from 'react';
import { redactText, redactUnknown } from '../../shared/redaction.js';
import {
  createInitialState,
  getOpeningTransmission,
  handleDtmf,
  handleInterrupt,
  handleVoicePrompt,
  tokenizeForStreaming,
} from '../../shared/submarineEngine.js';
import { buildConversationRelayTwiml } from '../../shared/twiml.js';
import type {
  ClueId,
  OpsFeedEvent,
  OutboundCrMessage,
  RedactedHandoff,
  SubmarineTelemetry,
  TranscriptEntry,
  WireFrame,
} from '../../shared/types.js';

export type RelayMode = 'live' | 'simulator';

function makeCallSid(): string {
  const rand = Math.random().toString(16).slice(2, 10).toUpperCase();
  return `CA1962SUB${rand}`;
}

export function useSubmarineRelay() {
  const [mode, setMode] = useState<RelayMode>('simulator');
  const [callSid, setCallSid] = useState<string>(() => makeCallSid());
  const [state, setState] = useState<SubmarineTelemetry>(() => createInitialState(callSid));
  const [transcript, setTranscript] = useState<TranscriptEntry[]>([]);
  const [streamingText, setStreamingText] = useState<string>('');
  const [isStreaming, setIsStreaming] = useState<boolean>(false);
  const [wireFrames, setWireFrames] = useState<WireFrame[]>([]);
  const [handoff, setHandoff] = useState<RedactedHandoff | null>(null);
  const [twimlXml, setTwimlXml] = useState<string>(() =>
    buildConversationRelayTwiml({
      wsUrl: 'wss://submarine-1962.example.com/ws/conversation-relay',
      handoffActionUrl: 'https://submarine-1962.example.com/handoff',
    })
  );

  const relayWsRef = useRef<WebSocket | null>(null);
  const opsWsRef = useRef<WebSocket | null>(null);
  const modeRef = useRef<RelayMode>('simulator');
  const stateRef = useRef<SubmarineTelemetry>(state);
  const transcriptRef = useRef<TranscriptEntry[]>(transcript);
  const streamingRef = useRef<string>('');
  const simAbortRef = useRef<AbortController | null>(null);
  const seqRef = useRef<number>(0);

  stateRef.current = state;
  transcriptRef.current = transcript;

  const pushWireFrame = useCallback(
    (sid: string, direction: WireFrame['direction'], payload: Record<string, unknown>) => {
      seqRef.current += 1;
      const frame: WireFrame = {
        id: `local-wf-${seqRef.current}`,
        callSid: sid,
        direction,
        timestamp: new Date().toISOString(),
        payload: redactUnknown(payload) as Record<string, unknown>,
      };
      setWireFrames((prev) => [...prev.slice(-49), frame]);
    },
    []
  );

  const appendLocalTranscript = useCallback(
    (
      speaker: TranscriptEntry['speaker'],
      text: string,
      extra?: Partial<Omit<TranscriptEntry, 'id' | 'speaker' | 'text' | 'timestamp'>>
    ): TranscriptEntry => {
      seqRef.current += 1;
      const entry: TranscriptEntry = {
        id: `local-tx-${seqRef.current}`,
        speaker,
        text: redactText(text).text,
        timestamp: new Date().toISOString(),
        ...extra,
      };
      setTranscript((prev) => {
        const next = [...prev.slice(-60), entry];
        transcriptRef.current = next;
        return next;
      });
      return entry;
    },
    []
  );

  const cancelSimulatorStream = useCallback((): string => {
    const partial = streamingRef.current.trim();
    if (simAbortRef.current && !simAbortRef.current.signal.aborted) {
      simAbortRef.current.abort();
    }
    simAbortRef.current = null;
    streamingRef.current = '';
    setStreamingText('');
    setIsStreaming(false);
    return partial;
  }, []);

  const runSimulatorStream = useCallback(
    async (
      sid: string,
      text: string,
      extra?: {
        clueUnlocked?: ClueId;
        dtmfDigit?: string;
        shouldEndCall?: boolean;
        handoff?: RedactedHandoff;
      }
    ) => {
      cancelSimulatorStream();
      const controller = new AbortController();
      simAbortRef.current = controller;
      streamingRef.current = '';
      setStreamingText('');
      setIsStreaming(true);

      const tokens = tokenizeForStreaming(text);
      for (let i = 0; i < tokens.length; i += 1) {
        if (controller.signal.aborted) return;
        const token = tokens[i];
        streamingRef.current += token;
        setStreamingText(streamingRef.current);
        pushWireFrame(sid, 'outbound', { type: 'text', token, last: false });

        if (i < tokens.length - 1) {
          const ok = await new Promise<boolean>((resolve) => {
            const onAbort = () => {
              clearTimeout(timer);
              resolve(false);
            };
            const timer = setTimeout(() => {
              controller.signal.removeEventListener('abort', onAbort);
              resolve(true);
            }, 52);
            controller.signal.addEventListener('abort', onAbort, { once: true });
          });
          if (!ok || controller.signal.aborted) return;
        }
      }

      if (controller.signal.aborted) return;

      pushWireFrame(sid, 'outbound', { type: 'text', token: '', last: true });
      const finalText = streamingRef.current.trim() || text;
      streamingRef.current = '';
      setStreamingText('');
      setIsStreaming(false);

      appendLocalTranscript('npc', finalText, {
        clueUnlocked: extra?.clueUnlocked,
        dtmfDigit: extra?.dtmfDigit,
      });

      if (extra?.shouldEndCall && extra.handoff) {
        setHandoff(extra.handoff);
        pushWireFrame(sid, 'outbound', {
          type: 'end',
          handoffData: JSON.stringify(extra.handoff),
        });
      }
    },
    [appendLocalTranscript, cancelSimulatorStream, pushWireFrame]
  );

  const cleanupSockets = useCallback(() => {
    if (relayWsRef.current) {
      relayWsRef.current.onclose = null;
      relayWsRef.current.onmessage = null;
      relayWsRef.current.close();
      relayWsRef.current = null;
    }
    if (opsWsRef.current) {
      opsWsRef.current.onclose = null;
      opsWsRef.current.onmessage = null;
      opsWsRef.current.close();
      opsWsRef.current = null;
    }
  }, []);

  const startSession = useCallback(
    async (sid: string) => {
      cleanupSockets();
      cancelSimulatorStream();

      const fresh = createInitialState(sid);
      setCallSid(sid);
      setState(fresh);
      stateRef.current = fresh;
      setTranscript([]);
      transcriptRef.current = [];
      setWireFrames([]);
      setHandoff(null);
      setStreamingText('');
      streamingRef.current = '';
      setIsStreaming(false);

      // Probe same-origin backend (/health). Falls back cleanly to Offline Simulator on GitHub Pages.
      let liveBackend = false;
      try {
        const res = await fetch('/health', { cache: 'no-store' });
        if (res.ok) {
          const data = (await res.json()) as { ok?: boolean; scenario?: string };
          if (data.ok && data.scenario === 'submarine-1962') {
            liveBackend = true;
          }
        }
      } catch {
        liveBackend = false;
      }

      if (liveBackend) {
        modeRef.current = 'live';
        setMode('live');

        try {
          const twimlRes = await fetch('/twiml', { cache: 'no-store' });
          if (twimlRes.ok) {
            setTwimlXml(await twimlRes.text());
          }
        } catch {
          // keep fallback TwiML
        }

        const wsProto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
        const host = window.location.host;

        const opsWs = new WebSocket(
          `${wsProto}//${host}/ws/ops-feed?callSid=${encodeURIComponent(sid)}`
        );
        opsWsRef.current = opsWs;

        opsWs.onmessage = (ev) => {
          try {
            const event = JSON.parse(String(ev.data)) as OpsFeedEvent;
            if (event.callSid !== sid) return;

            if (event.state) {
              setState(event.state);
              stateRef.current = event.state;
            }
            if (event.handoff) {
              setHandoff(event.handoff);
            }
            if (event.type === 'wire' && event.frame) {
              setWireFrames((prev) => [...prev.slice(-49), event.frame!]);
            }
            if (event.type === 'transcript' && event.entry) {
              setTranscript((prev) => {
                if (prev.some((x) => x.id === event.entry!.id)) return prev;
                const next = [...prev.slice(-60), event.entry!];
                transcriptRef.current = next;
                return next;
              });
            }
            if (event.type === 'interrupt') {
              streamingRef.current = '';
              setStreamingText('');
              setIsStreaming(false);
              if (event.entry) {
                setTranscript((prev) => {
                  if (prev.some((x) => x.id === event.entry!.id)) return prev;
                  const next = [...prev.slice(-60), event.entry!];
                  transcriptRef.current = next;
                  return next;
                });
              }
            }
          } catch {
            // ignore malformed frame
          }
        };

        const relayWs = new WebSocket(`${wsProto}//${host}/ws/conversation-relay`);
        relayWsRef.current = relayWs;

        relayWs.onopen = () => {
          relayWs.send(
            JSON.stringify({
              type: 'setup',
              callSid: sid,
              from: '+1-619-555-0148',
              to: '+1-619-555-0199',
              customParameters: {
                scenario: 'submarine-1962',
                vessel: 'Trieste-IV',
                crewBadge: 'CREW-BADGE-4419',
                expeditionCode: 'EXP-K19-8842',
                radioCallsign: 'WCX-4192',
                email: 'h.lind@scripps-archive.org',
              },
            })
          );
        };

        relayWs.onmessage = (ev) => {
          try {
            const msg = JSON.parse(String(ev.data)) as OutboundCrMessage;
            if (msg.type === 'text') {
              if (msg.token) {
                setIsStreaming(true);
                streamingRef.current += msg.token;
                setStreamingText(streamingRef.current);
              }
              if (msg.last) {
                streamingRef.current = '';
                setStreamingText('');
                setIsStreaming(false);
              }
            } else if (msg.type === 'end' && msg.handoffData) {
              setIsStreaming(false);
              streamingRef.current = '';
              setStreamingText('');
              try {
                const parsed = JSON.parse(msg.handoffData) as RedactedHandoff;
                setHandoff(parsed);
              } catch {
                // ignore
              }
            }
          } catch {
            // ignore
          }
        };

        return;
      }

      // Offline Simulator Mode (GitHub Pages / zero-server)
      modeRef.current = 'simulator';
      setMode('simulator');
      pushWireFrame(sid, 'inbound', {
        type: 'setup',
        callSid: sid,
        from: '+1-619-555-0148',
        customParameters: {
          scenario: 'submarine-1962',
          crewBadge: 'CREW-BADGE-4419',
          expeditionCode: 'EXP-K19-8842',
          radioCallsign: 'WCX-4192',
        },
      });
      const opening = getOpeningTransmission(fresh);
      void runSimulatorStream(sid, opening);
    },
    [cancelSimulatorStream, cleanupSockets, pushWireFrame, runSimulatorStream]
  );

  useEffect(() => {
    void startSession(callSid);
    return () => {
      cleanupSockets();
      cancelSimulatorStream();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const sendBargeIn = useCallback(() => {
    if (stateRef.current.ending) return;

    if (modeRef.current === 'live' && relayWsRef.current?.readyState === WebSocket.OPEN) {
      const partial = streamingRef.current.trim();
      relayWsRef.current.send(
        JSON.stringify({
          type: 'interrupt',
          utteranceUntilInterrupt: partial || 'Interrupted mid-transmission',
          durationUntilInterruptMs: 850,
        })
      );
      streamingRef.current = '';
      setStreamingText('');
      setIsStreaming(false);
      return;
    }

    const partial = cancelSimulatorStream();
    pushWireFrame(stateRef.current.callSid, 'inbound', {
      type: 'interrupt',
      utteranceUntilInterrupt: partial || 'Interrupted mid-transmission',
    });
    const nextState = handleInterrupt(stateRef.current, partial);
    setState(nextState);
    stateRef.current = nextState;

    if (partial) {
      appendLocalTranscript('npc', `${partial} [BARGE-IN ABORTED]`, { interrupted: true });
    }
    appendLocalTranscript(
      'system',
      `AbortController cancelled active stream — Dr. Lind halted downward trim toward Echo-7 (barge-ins: ${nextState.bargeInCount})`
    );
  }, [appendLocalTranscript, cancelSimulatorStream, pushWireFrame]);

  const sendDtmf = useCallback(
    (digit: string) => {
      if (stateRef.current.ending) return;

      if (modeRef.current === 'live' && relayWsRef.current?.readyState === WebSocket.OPEN) {
        streamingRef.current = '';
        setStreamingText('');
        relayWsRef.current.send(JSON.stringify({ type: 'dtmf', digit }));
        return;
      }

      cancelSimulatorStream();
      const sid = stateRef.current.callSid;
      pushWireFrame(sid, 'inbound', { type: 'dtmf', digit });
      appendLocalTranscript('operator', `DTMF relay [${digit}] transmitted on acoustic carrier`, {
        dtmfDigit: digit,
      });

      const res = handleDtmf(stateRef.current, digit, transcriptRef.current);
      setState(res.state);
      stateRef.current = res.state;
      if (res.handoff) {
        setHandoff(res.handoff);
      }

      void runSimulatorStream(sid, res.replyText, {
        clueUnlocked: res.clueUnlocked,
        dtmfDigit: digit,
        shouldEndCall: res.shouldEndCall,
        handoff: res.handoff,
      });
    },
    [appendLocalTranscript, cancelSimulatorStream, pushWireFrame, runSimulatorStream]
  );

  const sendVoicePrompt = useCallback(
    (promptText: string) => {
      const cleaned = promptText.trim();
      if (!cleaned || stateRef.current.ending) return;

      if (modeRef.current === 'live' && relayWsRef.current?.readyState === WebSocket.OPEN) {
        streamingRef.current = '';
        setStreamingText('');
        relayWsRef.current.send(
          JSON.stringify({ type: 'prompt', voicePrompt: cleaned, lang: 'en-US', last: true })
        );
        return;
      }

      cancelSimulatorStream();
      const sid = stateRef.current.callSid;
      pushWireFrame(sid, 'inbound', { type: 'prompt', voicePrompt: cleaned, lang: 'en-US', last: true });
      appendLocalTranscript('operator', cleaned);

      const res = handleVoicePrompt(stateRef.current, cleaned, transcriptRef.current);
      setState(res.state);
      stateRef.current = res.state;
      if (res.handoff) {
        setHandoff(res.handoff);
      }

      void runSimulatorStream(sid, res.replyText, {
        clueUnlocked: res.clueUnlocked,
        shouldEndCall: res.shouldEndCall,
        handoff: res.handoff,
      });
    },
    [appendLocalTranscript, cancelSimulatorStream, pushWireFrame, runSimulatorStream]
  );

  const resetSession = useCallback(() => {
    const nextSid = makeCallSid();
    void startSession(nextSid);
  }, [startSession]);

  return {
    mode,
    callSid,
    state,
    transcript,
    streamingText,
    isStreaming,
    wireFrames,
    handoff,
    twimlXml,
    sendBargeIn,
    sendDtmf,
    sendVoicePrompt,
    resetSession,
  };
}
