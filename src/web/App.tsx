import { useEffect } from 'react';
import { Anchor, RotateCcw, ShieldAlert, ShieldCheck } from 'lucide-react';
import { AcousticConsole } from './components/AcousticConsole';
import { ClueAuditLedger } from './components/ClueAuditLedger';
import { ProtocolInspector } from './components/ProtocolInspector';
import { TrenchCrossSection } from './components/TrenchCrossSection';
import { useSubmarineRelay } from './hooks/useSubmarineRelay';

export function App() {
  const {
    mode,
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
  } = useSubmarineRelay();

  useEffect(() => {
    const onKeyDown = (ev: KeyboardEvent) => {
      const target = ev.target as HTMLElement | null;
      const inInput =
        target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA');

      if (ev.key === 'Escape') {
        if (isStreaming && !state.ending) {
          ev.preventDefault();
          sendBargeIn();
        }
        return;
      }

      if (!inInput && !ev.metaKey && !ev.ctrlKey && !ev.altKey) {
        if (ev.key === '1' || ev.key === '2' || ev.key === '3' || ev.key === '9') {
          ev.preventDefault();
          sendDtmf(ev.key);
        }
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isStreaming, sendBargeIn, sendDtmf, state.ending]);

  const cluesVerified = state.clues.filter((c) => c.discovered).length;
  const co2Tone =
    state.co2Percent >= 3.2
      ? 'tone-coral'
      : state.co2Percent >= 1.8
        ? 'tone-amber'
        : 'tone-emerald';
  const depthTone =
    state.depthMeters === 0
      ? 'tone-emerald'
      : state.depthMeters >= 6600
        ? 'tone-coral'
        : state.ballastReleased
          ? 'tone-cyan'
          : 'tone-amber';

  const endingClass =
    state.ending === 'SURFACED_VENT_AVOIDED'
      ? 'ending-safe'
      : state.ending === 'SURFACED_MYSTERY_UNSOLVED'
        ? 'ending-warn'
        : 'ending-loss';

  return (
    <div className="app-shell">
      {/* Top Instrument Bar */}
      <header className="topbar">
        <div className="brand-group">
          <div className="brand-mark" aria-hidden="true">
            <Anchor size={16} strokeWidth={1.5} />
          </div>
          <div className="brand-titles">
            <h1 className="brand-name">Submarine 1962</h1>
            <span className="brand-context">
              Trieste-IV · Kermadec Trench · October 18, 1962
            </span>
          </div>
        </div>

        <div className="topbar-actions">
          <div className="mode-indicator" data-testid="relay-mode">
            <span className={`status-dot ${mode === 'live' ? 'dot-cyan' : 'dot-amber'}`} />
            <span>
              {mode === 'live' ? 'Live ConversationRelay' : 'Offline Bathyscaphe Simulator'}
            </span>
          </div>

          <button
            type="button"
            className="btn-quiet"
            data-testid="reset-dive-btn"
            onClick={resetSession}
          >
            <RotateCcw size={16} strokeWidth={1.5} aria-hidden="true" />
            <span>New dive</span>
          </button>
        </div>
      </header>

      {/* Four-Figure Hydrostatic Telemetry Strip */}
      <section className="telemetry-strip" aria-label="Bathyscaphe live telemetry">
        <div className="stat-card">
          <span className="stat-label">Depth</span>
          <div className="stat-row">
            <span className={`stat-value ${depthTone}`} data-testid="metric-depth">
              {state.depthMeters.toLocaleString()} m
            </span>
            <span className="stat-meta">
              {state.depthMeters === 0
                ? 'Surface lock'
                : state.ballastReleased
                  ? `+${state.ascentRateMPerTurn} m/turn`
                  : state.descentHalted
                    ? 'Trim halted'
                    : `${state.ascentRateMPerTurn} m/turn`}
            </span>
          </div>
        </div>

        <div className="stat-card">
          <span className="stat-label">Hull pressure</span>
          <div className="stat-row">
            <span className="stat-value" data-testid="metric-pressure">
              {state.pressureAtm} atm
            </span>
            <span className="stat-meta">685 atm fissure floor</span>
          </div>
        </div>

        <div className="stat-card">
          <span className="stat-label">Cabin CO2</span>
          <div className="stat-row">
            <span className={`stat-value ${co2Tone}`} data-testid="metric-co2">
              {state.co2Percent.toFixed(1)}%
            </span>
            <span className="stat-meta">
              {state.scrubberEngaged ? 'LiOH scrubbed' : '5.0% hypoxia limit'}
            </span>
          </div>
        </div>

        <div className="stat-card">
          <span className="stat-label">Hydrophone audits</span>
          <div className="stat-row">
            <span
              className={`stat-value ${cluesVerified === 3 ? 'tone-cyan' : ''}`}
              data-testid="metric-clues"
            >
              {cluesVerified} / 3
            </span>
            <span className="stat-meta" data-testid="metric-bargeins">
              Barge-ins: {state.bargeInCount}
            </span>
          </div>
        </div>
      </section>

      {/* Deterministic Ending Banner */}
      {state.ending && handoff && (
        <section
          className={`ending-banner ${endingClass}`}
          data-testid="ending-banner"
          aria-live="polite"
        >
          <div className="ending-main">
            <div className="ending-title">
              {state.ending === 'SURFACED_VENT_AVOIDED' ? (
                <ShieldCheck size={16} strokeWidth={1.5} aria-hidden="true" />
              ) : (
                <ShieldAlert size={16} strokeWidth={1.5} aria-hidden="true" />
              )}
              <span className="mono">{state.ending}</span>
            </div>
            <p className="ending-summary">{handoff.endingSummary}</p>
          </div>

          <div className="ending-digest">
            <span className="digest-label">SHA-256 redaction digest</span>
            <span className="digest-hash" data-testid="redaction-hash">
              {handoff.redactionHash}
            </span>
          </div>
        </section>
      )}

      {/* Primary Operational Console */}
      <main className="ops-grid">
        <TrenchCrossSection state={state} />
        <AcousticConsole
          state={state}
          transcript={transcript}
          streamingText={streamingText}
          isStreaming={isStreaming}
          onBargeIn={sendBargeIn}
          onDtmf={sendDtmf}
          onPrompt={sendVoicePrompt}
        />
      </main>

      {/* Lower Audit & Twilio Protocol Deck */}
      <div className="lower-grid">
        <ClueAuditLedger clues={state.clues} echo7Exposed={state.echo7Exposed} />
        <ProtocolInspector wireFrames={wireFrames} handoff={handoff} twimlXml={twimlXml} />
      </div>
    </div>
  );
}
