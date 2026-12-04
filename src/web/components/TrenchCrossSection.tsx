import { Compass } from 'lucide-react';
import type { SubmarineTelemetry } from '../../shared/types.js';

interface TrenchCrossSectionProps {
  state: SubmarineTelemetry;
}

const Y_SURFACE = 44;
const Y_FLOOR = 368;
const MAX_DEPTH = 6800;

function depthToY(depthMeters: number): number {
  const clamped = Math.min(MAX_DEPTH, Math.max(0, depthMeters));
  return Y_SURFACE + (clamped / MAX_DEPTH) * (Y_FLOOR - Y_SURFACE);
}

const DEPTH_TICKS = [
  { depth: 0, atm: 1, label: '0 m' },
  { depth: 1500, atm: 152, label: '1,500 m' },
  { depth: 3000, atm: 303, label: '3,000 m' },
  { depth: 4500, atm: 454, label: '4,500 m' },
  { depth: 6000, atm: 605, label: '6,000 m' },
  { depth: 6800, atm: 685, label: '6,800 m' },
];

export function TrenchCrossSection({ state }: TrenchCrossSectionProps) {
  const clue1 = state.clues.find((c) => c.id === 'CLUE-01')?.discovered ?? false;
  const clue2 = state.clues.find((c) => c.id === 'CLUE-02')?.discovered ?? false;
  const clue3 = state.clues.find((c) => c.id === 'CLUE-03')?.discovered ?? false;

  const subX = state.depthMeters === 0 ? 256 : state.echo7Exposed ? 264 : 326;
  const subY = depthToY(state.depthMeters);
  const echoX = 492;
  const echoY = depthToY(6690);
  const tetherX = 224;

  const isAscending = state.buoyancyState === 'POSITIVE_ASCENT';
  const isSurfaced = state.buoyancyState === 'SURFACED';
  const isBreach = state.buoyancyState === 'FISSURE_BREACH';

  const subAccent = isSurfaced
    ? '#10B981'
    : isBreach
      ? '#EF4444'
      : isAscending
        ? '#06B6D4'
        : '#F59E0B';

  const pingEast = state.lastPingBearingDeg === 114;
  const pingWest = state.lastPingBearingDeg === 288;

  // Keep Trieste-IV readout inside vertical bounds even when surfaced at 0 m
  const calloutOffsetY = state.depthMeters < 700 ? 28 : -22;

  return (
    <section className="panel" aria-label="Bathymetric trench cross-section">
      <div className="panel-header">
        <div className="panel-title-wrap">
          <Compass size={16} strokeWidth={1.5} className="panel-icon" aria-hidden="true" />
          <h2 className="panel-title">Kermadec Trench bathymetric profile</h2>
        </div>
        <span className="panel-meta">
          {state.buoyancyState === 'SURFACED'
            ? 'Surfaced · 0 m'
            : state.ballastReleased
              ? `Ascent +${state.ascentRateMPerTurn} m/turn`
              : state.descentHalted
                ? 'Trim halted · negative'
                : `Sinking ${state.ascentRateMPerTurn} m/turn`}
        </span>
      </div>

      <div className="trench-canvas-wrap">
        <svg
          className="trench-svg"
          viewBox="0 0 640 392"
          role="img"
          aria-label={`Bathymetric cross section showing Trieste-IV at ${state.depthMeters} meters and ${state.pressureAtm} atmospheres`}
        >
          <defs>
            <pattern
              id="fissureHatch"
              width="8"
              height="8"
              patternUnits="userSpaceOnUse"
              patternTransform="rotate(45)"
            >
              <line x1="0" y1="0" x2="0" y2="8" stroke="#EF4444" strokeOpacity="0.35" strokeWidth="1.5" />
            </pattern>
          </defs>

          {/* Quiet neutral ocean strata bands (flat neutral steps, no hue gradients) */}
          <rect x="0" y="0" width="640" height="392" fill="#0B151E" />
          <rect x="114" y="44" width="512" height="72" fill="#0F1D29" />
          <rect x="114" y="116" width="512" height="106" fill="#0C1822" />
          <rect x="114" y="222" width="512" height="146" fill="#09131C" />

          {/* Ruler column separator */}
          <line x1="114" y1="16" x2="114" y2="380" stroke="#E6F0F6" strokeOpacity="0.12" strokeWidth="1" />
          <text
            x="56"
            y="24"
            textAnchor="end"
            fill="#6E8699"
            fontFamily="IBM Plex Mono, monospace"
            fontSize="10"
          >
            Depth
          </text>
          <text
            x="106"
            y="24"
            textAnchor="end"
            fill="#6E8699"
            fontFamily="IBM Plex Mono, monospace"
            fontSize="10"
          >
            Press
          </text>

          {/* Horizontal hydrostatic depth & pressure grid */}
          {DEPTH_TICKS.map((tick) => {
            const y = depthToY(tick.depth);
            return (
              <g key={tick.depth}>
                <line
                  x1="114"
                  y1={y}
                  x2="626"
                  y2={y}
                  stroke="#E6F0F6"
                  strokeOpacity={tick.depth === 0 ? 0.24 : 0.08}
                  strokeDasharray={tick.depth === 0 ? undefined : '3 4'}
                  strokeWidth="1"
                />
                <text
                  x="56"
                  y={y + 3}
                  textAnchor="end"
                  fill="#9AB0C0"
                  fontFamily="IBM Plex Mono, monospace"
                  fontSize="10"
                >
                  {tick.label}
                </text>
                <text
                  x="106"
                  y={y + 3}
                  textAnchor="end"
                  fill="#6E8699"
                  fontFamily="IBM Plex Mono, monospace"
                  fontSize="10"
                >
                  {tick.atm}a
                </text>
              </g>
            );
          })}

          {/* West & East Kermadec Trench Bathymetric Walls */}
          <polygon
            points="114,194 146,214 166,268 184,332 204,368 114,368"
            fill="#12212D"
            stroke="#E6F0F6"
            strokeOpacity="0.14"
            strokeWidth="1"
          />
          <polygon
            points="626,184 584,218 552,272 528,334 452,368 626,368"
            fill="#12212D"
            stroke="#E6F0F6"
            strokeOpacity="0.14"
            strokeWidth="1"
          />
          <rect x="114" y="368" width="512" height="24" fill="#101C26" />

          {/* Volcanic Thermal Fissure Hazard Zone (East Floor) */}
          <path
            d="M 454 368 L 474 352 L 520 352 L 542 368 L 534 388 L 464 388 Z"
            fill="url(#fissureHatch)"
            stroke="#EF4444"
            strokeOpacity={clue2 || state.echo7Exposed ? 0.85 : 0.4}
            strokeWidth="1.2"
          />
          <text
            x="498"
            y="381"
            textAnchor="middle"
            fill={clue2 || state.echo7Exposed ? '#EF4444' : '#9AB0C0'}
            fontFamily="IBM Plex Mono, monospace"
            fontSize="10"
          >
            Volcanic fissure 6,800 m
          </text>

          {/* Hydrothermal Plume Vectors (visible when CLUE-02 discovered) */}
          {clue2 && (
            <g stroke="#EF4444" strokeWidth="1.2" fill="none" strokeOpacity="0.85">
              <path d="M 508 350 C 504 336, 512 324, 508 310" />
              <path d="M 522 350 C 518 334, 526 320, 522 304" />
              <path d="M 536 350 C 532 336, 540 324, 536 312" />
              <text
                x="522"
                y="294"
                textAnchor="middle"
                fill="#EF4444"
                stroke="none"
                fontFamily="IBM Plex Mono, monospace"
                fontSize="10"
              >
                +4.8 C plume / +0.9 m/s
              </text>
            </g>
          )}

          {/* Surface Recovery Ship R/V Glomar Horizon (0 m) */}
          <g transform="translate(194, 24)">
            <polygon
              points="4,20 14,12 72,12 82,20"
              fill="#1B2D3B"
              stroke="#E6F0F6"
              strokeOpacity="0.45"
              strokeWidth="1.2"
            />
            <rect x="28" y="4" width="24" height="8" fill="#152430" stroke="#E6F0F6" strokeOpacity="0.4" />
            <line x1="40" y1="4" x2="40" y2="-3" stroke="#06B6D4" strokeWidth="1.2" />
            <circle cx="40" cy="-4" r="2" fill="#06B6D4" />
            <text
              x="92"
              y="14"
              fill="#E6F0F6"
              fontFamily="IBM Plex Sans, sans-serif"
              fontSize="11"
              fontWeight="500"
            >
              R/V Glomar Horizon (0 m)
            </text>
          </g>

          {/* True Surface Recovery Tether (288 deg West Column) */}
          <line
            x1={tetherX}
            y1={Y_SURFACE}
            x2={tetherX}
            y2={336}
            stroke={clue3 || state.trueTetherLocked ? '#10B981' : '#6E8699'}
            strokeWidth={clue3 || state.trueTetherLocked ? 1.8 : 1.1}
            strokeDasharray={clue3 || state.trueTetherLocked ? undefined : '4 5'}
            strokeOpacity={clue3 || state.trueTetherLocked ? 0.95 : 0.45}
          />
          <circle
            cx={tetherX}
            cy={336}
            r="4"
            fill={clue3 || state.trueTetherLocked ? '#10B981' : '#152430'}
            stroke={clue3 || state.trueTetherLocked ? '#10B981' : '#6E8699'}
            strokeWidth="1.4"
          />
          <text
            x={tetherX - 8}
            y={128}
            textAnchor="end"
            fill={clue3 || state.trueTetherLocked ? '#10B981' : '#6E8699'}
            fontFamily="IBM Plex Mono, monospace"
            fontSize="10"
          >
            8.087 kHz
          </text>
          <text
            x={tetherX - 8}
            y={141}
            textAnchor="end"
            fill={clue3 || state.trueTetherLocked ? '#10B981' : '#6E8699'}
            fontFamily="IBM Plex Mono, monospace"
            fontSize="10"
          >
            {clue3 || state.trueTetherLocked ? 'True tether 288d' : 'West tether'}
          </text>

          {/* False "Echo-7" Sunken Steel Wreck Reflector on East Shelf */}
          <g transform={`translate(${echoX}, ${echoY})`}>
            <polygon
              points="-16,2 -8,-6 12,-5 18,3 -14,5"
              fill="#1B2D3B"
              stroke={state.echo7Exposed ? '#EF4444' : '#F59E0B'}
              strokeWidth="1.3"
            />
            <circle cx="0" cy="-6" r="3" fill={state.echo7Exposed ? '#EF4444' : '#F59E0B'} />
            {state.echo7Exposed && (
              <g stroke="#EF4444" strokeWidth="1.6">
                <line x1="-10" y1="-12" x2="10" y2="6" />
                <line x1="10" y1="-12" x2="-10" y2="6" />
              </g>
            )}
            <text
              x="-24"
              y="-4"
              textAnchor="end"
              fill={state.echo7Exposed ? '#EF4444' : '#F59E0B'}
              fontFamily="IBM Plex Mono, monospace"
              fontSize="10"
              fontWeight="500"
            >
              {state.echo7Exposed
                ? 'Echo-7 decoy (wreck)'
                : clue1
                  ? 'Echo-7 · 180d inv'
                  : 'Echo-7 · 114 deg'}
            </text>
          </g>

          {/* Active Hydrophone Ping Arcs & Bearing Ray */}
          {state.lastPingSeq > 0 && (
            <g key={`ping-${state.lastPingSeq}`}>
              <line
                x1={subX}
                y1={subY}
                x2={pingWest ? tetherX : echoX}
                y2={pingWest ? Math.min(320, subY + 12) : echoY}
                stroke={pingWest ? '#10B981' : '#06B6D4'}
                strokeOpacity="0.65"
                strokeWidth="1.2"
                strokeDasharray="4 3"
              />
              <circle
                cx={subX}
                cy={subY}
                r="26"
                fill="none"
                stroke={pingWest ? '#10B981' : '#06B6D4'}
                strokeOpacity="0.55"
                strokeWidth="1.1"
              />
              <circle
                cx={subX}
                cy={subY}
                r="46"
                fill="none"
                stroke={pingWest ? '#10B981' : '#06B6D4'}
                strokeOpacity="0.3"
                strokeWidth="1"
              />
              {pingEast && (
                <circle
                  cx={echoX}
                  cy={echoY}
                  r="18"
                  fill="none"
                  stroke="#F59E0B"
                  strokeOpacity="0.5"
                  strokeWidth="1"
                />
              )}
            </g>
          )}

          {/* Bathyscaphe Trieste-IV Live Depth Marker */}
          <g
            className="bathyscaphe-group"
            style={{ transform: `translate(${subX}px, ${subY}px)` }}
            data-testid="trieste-marker"
          >
            {/* Horizontal depth hairline to ruler */}
            <line
              x1={-(subX - 114)}
              y1="0"
              x2="-22"
              y2="0"
              stroke={subAccent}
              strokeOpacity="0.55"
              strokeWidth="1"
            />
            {/* Flotation hull */}
            <rect
              x="-20"
              y="-9"
              width="40"
              height="10"
              rx="4"
              fill="#152430"
              stroke={subAccent}
              strokeWidth="1.5"
            />
            {/* Conning sail */}
            <rect x="-4" y="-14" width="8" height="5" fill="#1B2D3B" stroke={subAccent} strokeWidth="1.2" />
            {/* Ventral observation sphere */}
            <circle cx="0" cy="6" r="6" fill="#0B151E" stroke={subAccent} strokeWidth="1.5" />
            <circle cx="2" cy="6" r="1.8" fill={subAccent} />
            {/* Ballast hopper status indicator */}
            {!state.ballastReleased && (
              <rect x="8" y="2" width="6" height="4" fill="#F59E0B" />
            )}

            {/* Vertical velocity chevron */}
            {isAscending && (
              <path d="M -29 4 L -25 -4 L -21 4" fill="none" stroke="#06B6D4" strokeWidth="1.5" />
            )}
            {!state.ballastReleased && !state.descentHalted && !isSurfaced && (
              <path d="M -29 -4 L -25 4 L -21 -4" fill="none" stroke="#EF4444" strokeWidth="1.5" />
            )}

            {/* Crisp Monospace Readout Callout */}
            <g transform={`translate(28, ${calloutOffsetY})`}>
              <rect
                x="0"
                y="-12"
                width="148"
                height="22"
                rx="4"
                fill="#101C26"
                stroke={subAccent}
                strokeOpacity="0.65"
                strokeWidth="1"
              />
              <text
                x="8"
                y="2"
                fill="#E6F0F6"
                fontFamily="IBM Plex Mono, monospace"
                fontSize="10.5"
                fontWeight="500"
              >
                {`Trieste-IV ${state.depthMeters}m ${state.pressureAtm}a`}
              </text>
            </g>
          </g>
        </svg>
      </div>

      <div className="trench-legend">
        <div className="legend-items">
          <span className="legend-item">
            <span className="status-dot dot-cyan" />
            <span>Trieste-IV</span>
          </span>
          <span className="legend-item">
            <span className="status-dot dot-emerald" />
            <span>Tether 288 deg</span>
          </span>
          <span className="legend-item">
            <span className="status-dot dot-amber" />
            <span>Echo-7 114 deg</span>
          </span>
          <span className="legend-item">
            <span className="status-dot dot-coral" />
            <span>Fissure 6,800 m</span>
          </span>
        </div>
        <span className="mono" style={{ fontSize: 11, color: 'var(--text-muted)' }}>
          Hull {state.hullIntegrityPct}%
        </span>
      </div>
    </section>
  );
}
