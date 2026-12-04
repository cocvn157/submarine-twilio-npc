import { type FormEvent, useEffect, useRef, useState } from 'react';
import { MicOff, Radio, Send } from 'lucide-react';
import { QUICK_OPERATOR_PROMPTS } from '../../shared/submarineEngine.js';
import type { SubmarineTelemetry, TranscriptEntry } from '../../shared/types.js';

interface AcousticConsoleProps {
  state: SubmarineTelemetry;
  transcript: TranscriptEntry[];
  streamingText: string;
  isStreaming: boolean;
  onBargeIn: () => void;
  onDtmf: (digit: string) => void;
  onPrompt: (text: string) => void;
}

export function AcousticConsole({
  state,
  transcript,
  streamingText,
  isStreaming,
  onBargeIn,
  onDtmf,
  onPrompt,
}: AcousticConsoleProps) {
  const [input, setInput] = useState('');
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const ended = state.ending !== null;

  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [transcript.length, streamingText]);

  const handleSubmit = (ev: FormEvent) => {
    ev.preventDefault();
    if (!input.trim() || ended) return;
    onPrompt(input);
    setInput('');
  };

  const cluesFound = state.clues.filter((c) => c.discovered).length;
  const co2High = state.co2Percent >= 3.2;

  return (
    <section className="panel" aria-label="Acoustic voice console and DTMF relays">
      <div className="panel-header">
        <div className="panel-title-wrap">
          <Radio size={16} strokeWidth={1.5} className="panel-icon" aria-hidden="true" />
          <h2 className="panel-title">UQC acoustic voice link</h2>
        </div>

        <div className="stream-header-actions">
          <button
            type="button"
            className="btn-barge-in"
            data-testid="barge-in-btn"
            disabled={!isStreaming || ended}
            onClick={onBargeIn}
            title="Abort Dr. Lind mid-sentence via AbortController"
          >
            <MicOff size={16} strokeWidth={1.5} aria-hidden="true" />
            <span>Interrupt</span>
            <kbd className="keycap keycap-brass">Esc</kbd>
          </button>
        </div>
      </div>

      {/* Live Acoustic Transcript */}
      <div className="transcript-box" ref={scrollRef} data-testid="transcript-box">
        {transcript.length === 0 && !streamingText && (
          <div className="tx-row">
            <span className="tx-speaker speaker-system">Relay</span>
            <span className="tx-text">Establishing underwater carrier to Trieste-IV</span>
          </div>
        )}

        {transcript.map((entry) => (
          <div
            key={entry.id}
            className={`tx-row ${entry.interrupted ? 'is-interrupted' : ''}`}
          >
            <span className={`tx-speaker speaker-${entry.speaker}`}>
              {entry.speaker === 'npc'
                ? 'Dr. Lind'
                : entry.speaker === 'operator'
                  ? 'Surface'
                  : 'Relay'}
            </span>
            <span className="tx-text">
              {entry.text}
              {entry.interrupted && <span className="tx-tag">Aborted</span>}
              {entry.clueUnlocked && (
                <span className="tx-tag tag-clue">{entry.clueUnlocked}</span>
              )}
            </span>
          </div>
        ))}

        {streamingText && (
          <div className="tx-row" data-testid="live-stream-row">
            <span className="tx-speaker speaker-npc">Dr. Lind</span>
            <span className="tx-text">
              {streamingText}
              <span className="stream-cursor" aria-hidden="true" />
            </span>
          </div>
        )}
      </div>

      {/* DTMF Bathyscaphe Emergency Relays (1/2/3/9) */}
      <div className="dtmf-grid" role="group" aria-label="DTMF bathyscaphe emergency relays">
        <button
          type="button"
          className={`dtmf-btn ${state.ballastReleased ? 'is-done' : ''}`}
          data-testid="dtmf-1"
          disabled={ended}
          onClick={() => onDtmf('1')}
        >
          <kbd className="keycap keycap-brass">1</kbd>
          <span className="dtmf-copy">
            <span className="dtmf-title">Release steel-shot ballast</span>
            <span className="dtmf-sub">
              {state.ballastReleased ? 'Positive +420 m/turn' : 'Starboard hopper jammed'}
            </span>
          </span>
        </button>

        <button
          type="button"
          className={`dtmf-btn ${
            state.scrubberEngaged ? 'is-done' : co2High ? 'is-alert' : ''
          }`}
          data-testid="dtmf-2"
          disabled={ended}
          onClick={() => onDtmf('2')}
        >
          <kbd className="keycap keycap-brass">2</kbd>
          <span className="dtmf-copy">
            <span className="dtmf-title">Engage CO2 scrubber</span>
            <span className="dtmf-sub">
              {state.scrubberEngaged
                ? `LiOH active · ${state.co2Percent.toFixed(1)}%`
                : `Cabin CO2 ${state.co2Percent.toFixed(1)}%`}
            </span>
          </span>
        </button>

        <button
          type="button"
          className={`dtmf-btn ${cluesFound === 3 ? 'is-done' : ''}`}
          data-testid="dtmf-3"
          disabled={ended}
          onClick={() => onDtmf('3')}
        >
          <kbd className="keycap keycap-brass">3</kbd>
          <span className="dtmf-copy">
            <span className="dtmf-title">Fire hydrophone ping</span>
            <span className="dtmf-sub">
              {cluesFound === 3
                ? 'Echo-7 disproved (3/3)'
                : `Echo audit ${cluesFound}/3 logged`}
            </span>
          </span>
        </button>

        <button
          type="button"
          className="dtmf-btn is-primary-lock"
          data-testid="dtmf-9"
          disabled={ended}
          onClick={() => onDtmf('9')}
        >
          <kbd className="keycap keycap-brass">9</kbd>
          <span className="dtmf-copy">
            <span className="dtmf-title">Lock recovery beacon</span>
            <span className="dtmf-sub">
              {ended ? `Sealed · ${state.ending}` : 'Surface handoff & end call'}
            </span>
          </span>
        </button>
      </div>

      {/* Quick Spoken Operator Prompts */}
      <div className="quick-prompts">
        {QUICK_OPERATOR_PROMPTS.map((item, index) => (
          <button
            key={item.label}
            type="button"
            className="prompt-chip"
            data-testid={`quick-prompt-${index}`}
            disabled={ended}
            onClick={() => onPrompt(item.prompt)}
          >
            {item.label}
          </button>
        ))}
      </div>

      {/* Operator Voice Prompt Input */}
      <form className="prompt-form" onSubmit={handleSubmit}>
        <input
          type="text"
          className="prompt-input"
          data-testid="voice-prompt-input"
          value={input}
          onChange={(e) => setInput(e.target.value)}
          disabled={ended}
          placeholder="Speak to Dr. Henrik Lind on UQC acoustic telephone"
          aria-label="Operator voice prompt"
        />
        <button
          type="submit"
          className="btn-primary"
          data-testid="voice-prompt-submit"
          disabled={ended || !input.trim()}
        >
          <Send size={16} strokeWidth={1.5} aria-hidden="true" />
          <span>Transmit</span>
        </button>
      </form>
    </section>
  );
}
