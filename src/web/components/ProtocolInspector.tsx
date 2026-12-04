import { useState } from 'react';
import { Terminal } from 'lucide-react';
import type { RedactedHandoff, WireFrame } from '../../shared/types.js';

interface ProtocolInspectorProps {
  wireFrames: WireFrame[];
  handoff: RedactedHandoff | null;
  twimlXml: string;
}

type InspectorTab = 'wire' | 'handoff' | 'twiml';

export function ProtocolInspector({ wireFrames, handoff, twimlXml }: ProtocolInspectorProps) {
  const [tab, setTab] = useState<InspectorTab>('wire');

  return (
    <section className="panel" aria-label="Twilio ConversationRelay protocol inspector">
      <div className="panel-header">
        <div className="panel-title-wrap">
          <Terminal size={16} strokeWidth={1.5} className="panel-icon" aria-hidden="true" />
          <h2 className="panel-title">Twilio ConversationRelay inspector</h2>
        </div>

        <div className="tab-strip" role="tablist" aria-label="Protocol tabs">
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'wire'}
            data-testid="tab-wire"
            className={`tab-btn ${tab === 'wire' ? 'is-active' : ''}`}
            onClick={() => setTab('wire')}
          >
            Wire frames
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'handoff'}
            data-testid="tab-handoff"
            className={`tab-btn ${tab === 'handoff' ? 'is-active' : ''}`}
            onClick={() => setTab('handoff')}
          >
            Redacted handoff
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'twiml'}
            data-testid="tab-twiml"
            className={`tab-btn ${tab === 'twiml' ? 'is-active' : ''}`}
            onClick={() => setTab('twiml')}
          >
            TwiML webhook
          </button>
        </div>
      </div>

      {tab === 'wire' && (
        <div className="wire-list" data-testid="wire-viewer">
          {wireFrames.length === 0 ? (
            <pre className="code-viewer">Waiting for ConversationRelay WebSocket frames</pre>
          ) : (
            wireFrames
              .slice(-18)
              .reverse()
              .map((frame) => (
                <div key={frame.id} className="wire-item">
                  <span
                    className={`wire-dir ${
                      frame.direction === 'inbound' ? 'dir-in' : 'dir-out'
                    }`}
                  >
                    {frame.direction === 'inbound' ? 'IN' : 'OUT'}
                  </span>
                  <span className="wire-payload">{JSON.stringify(frame.payload)}</span>
                </div>
              ))
          )}
        </div>
      )}

      {tab === 'handoff' && (
        <pre className="code-viewer" data-testid="handoff-viewer">
          {handoff
            ? JSON.stringify(handoff, null, 2)
            : 'Press DTMF relay 9 (Lock recovery beacon) to seal the PII-redacted Oceanographic Recovery Handoff and compute its 16-hex FIPS 180-4 SHA-256 digest.'}
        </pre>
      )}

      {tab === 'twiml' && (
        <pre className="code-viewer" data-testid="twiml-viewer">
          {twimlXml}
        </pre>
      )}
    </section>
  );
}
