import { CheckCircle2, CircleDashed, Radar } from 'lucide-react';
import type { HydrophoneClue } from '../../shared/types.js';

interface ClueAuditLedgerProps {
  clues: HydrophoneClue[];
  echo7Exposed: boolean;
}

export function ClueAuditLedger({ clues, echo7Exposed }: ClueAuditLedgerProps) {
  const verifiedCount = clues.filter((c) => c.discovered).length;

  return (
    <section className="panel" aria-label="Hydrophone contradiction audit ledger">
      <div className="panel-header">
        <div className="panel-title-wrap">
          <Radar size={16} strokeWidth={1.5} className="panel-icon" aria-hidden="true" />
          <h2 className="panel-title">Hydrophone audit ledger</h2>
        </div>
        <span className="panel-meta">
          {echo7Exposed ? 'Echo-7 disproved · 3/3' : `${verifiedCount} of 3 verified`}
        </span>
      </div>

      <div className="clue-list">
        {clues.map((clue) => (
          <div
            key={clue.id}
            className={`clue-row ${clue.discovered ? 'is-verified' : ''}`}
            data-testid={`clue-${clue.id.toLowerCase()}`}
          >
            <div className="clue-icon-box" aria-hidden="true">
              {clue.discovered ? (
                <CheckCircle2 size={16} strokeWidth={1.5} />
              ) : (
                <CircleDashed size={16} strokeWidth={1.5} />
              )}
            </div>
            <div className="clue-body">
              <div className="clue-head">
                <span className="clue-title">
                  {clue.id} · {clue.title}
                </span>
                <span className="clue-sig">
                  {clue.discovered ? clue.acousticSignature : `Bearing ${clue.bearingDeg} deg`}
                </span>
              </div>
              <p className="clue-desc">
                {clue.discovered
                  ? clue.summary
                  : `Pending ${clue.channel} check. Use relay 3 or ask Dr. Lind to verify this anomaly.`}
              </p>
            </div>
          </div>
        ))}
      </div>
    </section>
  );
}
