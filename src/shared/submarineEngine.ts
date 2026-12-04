import { buildRedactedHandoff, type RawExpeditionIdentity } from './redaction.js';
import type {
  ClueId,
  CognitionState,
  EngineActionResult,
  HydrophoneClue,
  SubmarineTelemetry,
  TranscriptEntry,
} from './types.js';

export const INITIAL_DEPTH_METERS = 6400;
export const FISSURE_CRUSH_DEPTH_METERS = 6800;
export const FATAL_CO2_PERCENT = 5.0;
export const HYPOXIA_WARNING_CO2_PERCENT = 3.2;
export const SCRUBBED_CO2_PERCENT = 0.6;
export const CONTROLLED_ASCENT_RATE = 420;
export const NEGATIVE_DESCENT_RATE = -140;

export function computePressureAtm(depthMeters: number): number {
  const clamped = Math.max(0, depthMeters);
  return Math.round(1 + clamped * 0.100625);
}

export function round1(value: number): number {
  return Math.round(value * 10) / 10;
}

export function deriveCognitionState(co2Percent: number, scrubberEngaged: boolean): CognitionState {
  if (scrubberEngaged && co2Percent < 1.0) {
    return 'CLEAR';
  }
  if (co2Percent >= HYPOXIA_WARNING_CO2_PERCENT) {
    return 'HYPOXIC_CONFUSION';
  }
  if (co2Percent >= 1.5) {
    return 'ELEVATED_CO2';
  }
  return 'NOMINAL';
}

export function createInitialClues(): HydrophoneClue[] {
  return [
    {
      id: 'CLUE-01',
      title: 'Phase-inverted wreck reflection',
      channel: '4.2 kHz UQC Active Ping',
      bearingDeg: 114,
      summary:
        'Echo-7 returns a 180-degree phase-inverted reflection with +19 ms metallic hull ringing off a sunken steel wreck on the east trench shelf.',
      acousticSignature: '4.20 kHz / 180 deg inv / +19 ms multipath',
      discovered: false,
      discoveredAtTurn: null,
    },
    {
      id: 'CLUE-02',
      title: 'Hydrothermal plume Doppler shift',
      channel: 'Bottom Thermistor & Doppler Array',
      bearingDeg: 114,
      summary:
        'Water temperature spikes +4.8 C above ambient abyssal floor with +0.9 m/s upward Doppler shear directly beneath Echo-7, marking an active volcanic fissure.',
      acousticSignature: '6.1 C (+4.8 C delta) / +0.9 m/s plume shear',
      discovered: false,
      discoveredAtTurn: null,
    },
    {
      id: 'CLUE-03',
      title: 'Recovery tether clock mismatch',
      channel: '8.087 kHz Surface Tether Chronometer',
      bearingDeg: 288,
      summary:
        'R/V Glomar Horizon recovery tether pulses cleanly every 2.00 s on bearing 288 deg west wall, whereas Echo-7 repeats a 1.47 s decoy bounce 310 m over the fissure.',
      acousticSignature: 'True 8.087 kHz @ 2.00 s vs Echo-7 1.47 s',
      discovered: false,
      discoveredAtTurn: null,
    },
  ];
}

export function createInitialState(
  callSid: string,
  timestampIso = '1962-10-18T02:14:00Z'
): SubmarineTelemetry {
  return {
    callSid,
    vessel: 'Trieste-IV',
    pilot: 'Dr. Henrik Lind',
    trenchStation: 'Kermadec Trench K-19',
    timestampIso,
    turn: 0,
    depthMeters: INITIAL_DEPTH_METERS,
    pressureAtm: computePressureAtm(INITIAL_DEPTH_METERS),
    co2Percent: 1.8,
    hullIntegrityPct: 86,
    buoyancyState: 'NEGATIVE_JAMMED',
    cognitionState: 'ELEVATED_CO2',
    ascentRateMPerTurn: NEGATIVE_DESCENT_RATE,
    ballastReleased: false,
    scrubberEngaged: false,
    descentHalted: false,
    echo7Exposed: false,
    trueTetherLocked: false,
    pingCount: 0,
    lastPingBearingDeg: null,
    lastPingSeq: 0,
    bargeInCount: 0,
    clues: createInitialClues(),
    ending: null,
    statusNote: 'Starboard steel-shot hopper jammed — pilot drifting toward Echo-7 bearing 114 deg',
  };
}

export function getOpeningTransmission(state: SubmarineTelemetry): string {
  return (
    `Glomar Horizon, this is ${state.pilot} inside ${state.vessel} at ${state.depthMeters} meters and ` +
    `${state.pressureAtm} atmospheres. My starboard steel-shot ballast hopper is jammed solid, cabin CO2 is climbing ` +
    `from ${state.co2Percent.toFixed(1)} percent, and my instruments look blurred. I am opening the trim valve now to ` +
    `descend toward the Echo-7 transponder on bearing 114 degrees—wait, the return pulse keeps pulling me deeper toward the trench floor...`
  );
}

export function tokenizeForStreaming(text: string): string[] {
  const words = text.trim().split(/\s+/).filter(Boolean);
  const chunks: string[] = [];
  for (let i = 0; i < words.length; i += 2) {
    const slice = words.slice(i, i + 2).join(' ');
    chunks.push(i + 2 < words.length ? `${slice} ` : slice);
  }
  return chunks.length > 0 ? chunks : [''];
}

function cloneState(state: SubmarineTelemetry): SubmarineTelemetry {
  return {
    ...state,
    clues: state.clues.map((c) => ({ ...c })),
  };
}

function unlockClue(state: SubmarineTelemetry, targetId?: ClueId): HydrophoneClue | undefined {
  let clue: HydrophoneClue | undefined;
  if (targetId) {
    clue = state.clues.find((c) => c.id === targetId && !c.discovered);
  }
  if (!clue) {
    clue = state.clues.find((c) => !c.discovered);
  }
  if (!clue) {
    return undefined;
  }
  clue.discovered = true;
  clue.discoveredAtTurn = state.turn;
  state.lastPingBearingDeg = clue.bearingDeg;
  state.lastPingSeq += 1;

  if (state.clues.every((c) => c.discovered)) {
    state.echo7Exposed = true;
    state.trueTetherLocked = true;
  }
  return clue;
}

function checkAbyssalLoss(
  state: SubmarineTelemetry,
  transcript: TranscriptEntry[],
  rawIdentity?: RawExpeditionIdentity
): EngineActionResult | null {
  if (state.depthMeters >= FISSURE_CRUSH_DEPTH_METERS) {
    state.depthMeters = FISSURE_CRUSH_DEPTH_METERS;
    state.pressureAtm = computePressureAtm(state.depthMeters);
    state.hullIntegrityPct = 18;
    state.buoyancyState = 'FISSURE_BREACH';
    state.ending = 'ABYSSAL_LOSS';
    state.statusNote = 'Volcanic fissure thermal breach at 6,800 m — acoustic carrier lost';
    const replyText =
      'Hull groaning at 6,800 meters—thermal shock across the viewport over Echo-7. Buoyancy lost, acoustic carrier breaking up.';
    const handoff = buildRedactedHandoff(state, transcript, rawIdentity);
    return {
      state,
      replyText,
      shouldEndCall: true,
      handoff,
      systemEvent: 'ABYSSAL_LOSS triggered at 6,800 m fissure floor',
    };
  }

  if (state.co2Percent >= FATAL_CO2_PERCENT) {
    state.co2Percent = round1(state.co2Percent);
    state.cognitionState = 'HYPOXIC_CONFUSION';
    state.buoyancyState = 'FISSURE_BREACH';
    state.ending = 'ABYSSAL_LOSS';
    state.statusNote = 'Cabin CO2 exceeded 5.0% hypoxia threshold — pilot incapacitated';
    const replyText =
      'Cabin CO2 past five percent... cannot hold the controls or read the depth gauge. Going dark on carrier.';
    const handoff = buildRedactedHandoff(state, transcript, rawIdentity);
    return {
      state,
      replyText,
      shouldEndCall: true,
      handoff,
      systemEvent: 'ABYSSAL_LOSS triggered by CO2 hypoxia >= 5.0%',
    };
  }

  return null;
}

export function handleInterrupt(
  prevState: SubmarineTelemetry,
  utteranceUntilInterrupt = ''
): SubmarineTelemetry {
  const next = cloneState(prevState);
  next.bargeInCount += 1;
  next.descentHalted = true;
  next.statusNote = utteranceUntilInterrupt
    ? 'Barge-in captured — Dr. Lind halted downward trim toward Echo-7'
    : 'Mid-sentence interrupt acknowledged — downward trim valve closed';
  return next;
}

function advanceWatchCycle(next: SubmarineTelemetry, includeCo2Exertion = false): void {
  next.turn += 1;
  if (next.ballastReleased) {
    next.depthMeters = Math.max(0, next.depthMeters - CONTROLLED_ASCENT_RATE);
    next.ascentRateMPerTurn = next.depthMeters === 0 ? 0 : CONTROLLED_ASCENT_RATE;
    next.buoyancyState = next.depthMeters === 0 ? 'SURFACED' : 'POSITIVE_ASCENT';
    next.hullIntegrityPct = Math.min(97, next.hullIntegrityPct + 2);
  } else if (!next.descentHalted) {
    next.depthMeters = Math.min(FISSURE_CRUSH_DEPTH_METERS, next.depthMeters + Math.abs(NEGATIVE_DESCENT_RATE));
    next.hullIntegrityPct = Math.max(24, next.hullIntegrityPct - 4);
  }

  next.pressureAtm = computePressureAtm(next.depthMeters);

  if (next.scrubberEngaged) {
    next.co2Percent = round1(Math.min(0.8, Math.max(SCRUBBED_CO2_PERCENT, next.co2Percent + 0.05)));
  } else {
    const delta = includeCo2Exertion ? 1.6 : 0.7;
    next.co2Percent = round1(next.co2Percent + delta);
  }
  next.cognitionState = deriveCognitionState(next.co2Percent, next.scrubberEngaged);
}

export function executeBallastRelease(
  prevState: SubmarineTelemetry,
  transcript: TranscriptEntry[],
  rawIdentity?: RawExpeditionIdentity
): EngineActionResult {
  const next = cloneState(prevState);
  if (next.ending) {
    return {
      state: next,
      replyText: 'Surface recovery sequence already closed.',
      shouldEndCall: false,
    };
  }

  const firstRelease = !next.ballastReleased;
  next.ballastReleased = true;
  next.descentHalted = true;
  next.buoyancyState = 'POSITIVE_ASCENT';
  next.ascentRateMPerTurn = CONTROLLED_ASCENT_RATE;

  advanceWatchCycle(next, firstRelease);

  const loss = checkAbyssalLoss(next, transcript, rawIdentity);
  if (loss) return loss;

  const co2Warning =
    !next.scrubberEngaged && next.co2Percent >= HYPOXIA_WARNING_CO2_PERCENT
      ? ` Warning: exertion pushed cabin CO2 to ${next.co2Percent.toFixed(1)} percent—fire relay 2 for the reserve lithium scrubber now.`
      : ` Cabin CO2 steady at ${next.co2Percent.toFixed(1)} percent.`;

  next.statusNote = firstRelease
    ? `Auxiliary steel-shot released — ascending +${CONTROLLED_ASCENT_RATE} m/turn (${next.depthMeters} m, ${next.pressureAtm} atm)`
    : `Positive ascent sustained at +${CONTROLLED_ASCENT_RATE} m/turn (${next.depthMeters} m, ${next.pressureAtm} atm)`;

  const replyText = firstRelease
    ? `Electromagnet auxiliary ballast release fired. Starboard steel shot cleared the hopper—Trieste-IV flipped positive at plus 420 meters per turn. Depth now ${next.depthMeters} meters, hull pressure down to ${next.pressureAtm} atmospheres.${co2Warning}`
    : `Maintaining auxiliary positive buoyancy. Passing ${next.depthMeters} meters at ${next.pressureAtm} atmospheres.${co2Warning}`;

  return {
    state: next,
    replyText,
    shouldEndCall: false,
    systemEvent: firstRelease
      ? 'DTMF 1: Auxiliary steel-shot ballast released (+420 m/turn)'
      : 'DTMF 1: Positive ascent trim confirmed',
  };
}

export function executeCo2Scrubber(
  prevState: SubmarineTelemetry,
  transcript: TranscriptEntry[],
  rawIdentity?: RawExpeditionIdentity
): EngineActionResult {
  const next = cloneState(prevState);
  if (next.ending) {
    return {
      state: next,
      replyText: 'Surface recovery sequence already closed.',
      shouldEndCall: false,
    };
  }

  const priorCo2 = next.co2Percent;
  next.scrubberEngaged = true;
  next.co2Percent = SCRUBBED_CO2_PERCENT;
  next.cognitionState = 'CLEAR';

  next.turn += 1;
  if (next.ballastReleased) {
    next.depthMeters = Math.max(0, next.depthMeters - CONTROLLED_ASCENT_RATE);
    next.pressureAtm = computePressureAtm(next.depthMeters);
    next.buoyancyState = next.depthMeters === 0 ? 'SURFACED' : 'POSITIVE_ASCENT';
    next.ascentRateMPerTurn = next.depthMeters === 0 ? 0 : CONTROLLED_ASCENT_RATE;
    next.hullIntegrityPct = Math.min(97, next.hullIntegrityPct + 2);
  } else if (!next.descentHalted) {
    next.depthMeters = Math.min(FISSURE_CRUSH_DEPTH_METERS, next.depthMeters + Math.abs(NEGATIVE_DESCENT_RATE));
    next.pressureAtm = computePressureAtm(next.depthMeters);
  }

  const loss = checkAbyssalLoss(next, transcript, rawIdentity);
  if (loss) return loss;

  next.statusNote = `Reserve LiOH/soda-lime scrubber active — CO2 dropped ${priorCo2.toFixed(1)}% to ${next.co2Percent.toFixed(1)}%`;

  const ascentNote = next.ballastReleased
    ? ` Climbing through ${next.depthMeters} meters at ${next.pressureAtm} atmospheres.`
    : ` Depth holding at ${next.depthMeters} meters—release ballast on relay 1 to begin ascent.`;

  const replyText =
    `Reserve lithium hydroxide and soda-lime scrubber online with O2 bleed. Cabin CO2 plunged from ${priorCo2.toFixed(1)} ` +
    `percent down to ${next.co2Percent.toFixed(1)} percent. My head is clear again.${ascentNote} Ready for hydrophone bearing ping on relay 3.`;

  return {
    state: next,
    replyText,
    shouldEndCall: false,
    systemEvent: `DTMF 2: CO2 scrubbed ${priorCo2.toFixed(1)}% -> ${next.co2Percent.toFixed(1)}%`,
  };
}

export function executeHydrophonePing(
  prevState: SubmarineTelemetry,
  transcript: TranscriptEntry[],
  targetClue?: ClueId,
  rawIdentity?: RawExpeditionIdentity
): EngineActionResult {
  const next = cloneState(prevState);
  if (next.ending) {
    return {
      state: next,
      replyText: 'Surface recovery sequence already closed.',
      shouldEndCall: false,
    };
  }

  next.pingCount += 1;
  advanceWatchCycle(next, false);

  const loss = checkAbyssalLoss(next, transcript, rawIdentity);
  if (loss) return loss;

  const clue = unlockClue(next, targetClue);
  const discoveredCount = next.clues.filter((c) => c.discovered).length;

  if (!clue) {
    next.lastPingBearingDeg = 288;
    next.lastPingSeq += 1;
    next.statusNote = `All 3/3 hydrophone contradictions verified — Echo-7 disproved (${next.depthMeters} m)`;
    return {
      state: next,
      replyText:
        `Hydrophone sweep confirms clear ascent corridor on bearing 288 degrees toward Glomar Horizon. All three ` +
        `contradictions against Echo-7 are logged. Passing ${next.depthMeters} meters at ${next.pressureAtm} atmospheres—press relay 9 to lock the surface recovery beacon.`,
      shouldEndCall: false,
      systemEvent: 'DTMF 3: Clear west recovery corridor re-verified (3/3 clues)',
    };
  }

  let replyText = '';
  if (clue.id === 'CLUE-01') {
    replyText =
      `Active 4.2 kilohertz hydrophone ping away on bearing 114 degrees. Echo-7 just came back 180 degrees phase-inverted ` +
      `with 19 millisecond metallic hull ringing—that is a sunken steel wreck acting as a reflector, not a surface tether. ` +
      `Audit 1 of 3 logged at ${next.depthMeters} meters.`;
  } else if (clue.id === 'CLUE-02') {
    replyText =
      `Cross-checking bottom thermistor and Doppler array beneath Echo-7. Water temperature jumped plus 4.8 degrees Celsius ` +
      `with a 0.9 meter per second upward plume shear. There is an active volcanic fissure chimney directly underneath that decoy. ` +
      `Audit 2 of 3 logged at ${next.depthMeters} meters.`;
  } else {
    replyText =
      `Comparing beacon chronometers now. True Glomar Horizon recovery tether pulses cleanly at 2.00 seconds on 8.087 kilohertz ` +
      `bearing 288 degrees west wall, while Echo-7 repeats a 1.47 second wartime-wreck bounce 310 meters over the fissure. ` +
      `Echo-7 is completely disproved—3 of 3 audits complete at ${next.depthMeters} meters. Ready for relay 9 surface recovery lock.`;
  }

  next.statusNote = next.echo7Exposed
    ? `Echo-7 phantom reflector exposed (3/3) — west tether 288 deg locked`
    : `Hydrophone audit ${discoveredCount}/3 logged: ${clue.title}`;

  return {
    state: next,
    replyText,
    clueUnlocked: clue.id,
    shouldEndCall: false,
    systemEvent: `Hydrophone ping uncovered ${clue.id} (${discoveredCount}/3)`,
  };
}

export function executeRecoveryBeaconLock(
  prevState: SubmarineTelemetry,
  transcript: TranscriptEntry[],
  rawIdentity?: RawExpeditionIdentity
): EngineActionResult {
  const next = cloneState(prevState);
  next.turn += 1;

  const canSurfaceSafely =
    next.ballastReleased &&
    next.scrubberEngaged &&
    next.co2Percent < 4.0 &&
    next.depthMeters < FISSURE_CRUSH_DEPTH_METERS - 50;

  if (!canSurfaceSafely) {
    next.ending = 'ABYSSAL_LOSS';
    next.buoyancyState = 'FISSURE_BREACH';
    next.statusNote = 'Recovery lock aborted — Trieste-IV lacked positive buoyancy or safe CO2 scrub';
    const replyText =
      'Surface recovery beacon failed to lock—Trieste-IV cannot clear the Kermadec trench without released steel-shot ballast ' +
      'and a scrubbed cabin atmosphere. Transmitting emergency redacted loss telemetry.';
    const handoff = buildRedactedHandoff(next, transcript, rawIdentity);
    return {
      state: next,
      replyText,
      shouldEndCall: true,
      handoff,
      systemEvent: 'DTMF 9: Ending ABYSSAL_LOSS — redacted handoff sealed',
    };
  }

  // Complete controlled ascent to 0 m surface rendezvous alongside R/V Glomar Horizon
  next.depthMeters = 0;
  next.pressureAtm = computePressureAtm(0);
  next.ascentRateMPerTurn = 0;
  next.buoyancyState = 'SURFACED';
  next.hullIntegrityPct = Math.min(98, next.hullIntegrityPct + 4);

  const allCluesFound = next.clues.every((c) => c.discovered);
  if (allCluesFound) {
    next.echo7Exposed = true;
    next.trueTetherLocked = true;
    next.ending = 'SURFACED_VENT_AVOIDED';
    next.statusNote = 'Trieste-IV surfaced at 0 m (1 atm) — Echo-7 fissure hazard quarantined';
    const replyText =
      'Surface recovery beacon locked on 8.087 kilohertz. Trieste-IV has breached the surface at zero meters and one atmosphere ' +
      'alongside Glomar Horizon. Echo-7 is formally logged as a phantom wreck reflector over the east volcanic fissure. ' +
      'Closing acoustic link and transferring redacted oceanographic recovery handoff.';
    const handoff = buildRedactedHandoff(next, transcript, rawIdentity);
    return {
      state: next,
      replyText,
      shouldEndCall: true,
      handoff,
      systemEvent: 'DTMF 9: Ending SURFACED_VENT_AVOIDED — redacted handoff sealed',
    };
  }

  next.ending = 'SURFACED_MYSTERY_UNSOLVED';
  next.statusNote = 'Trieste-IV surfaced at 0 m (1 atm) — Echo-7 anomaly unverified';
  const foundCount = next.clues.filter((c) => c.discovered).length;
  const replyText =
    `Surface recovery beacon locked. Trieste-IV surfaced safely at zero meters and one atmosphere with cabin CO2 at ` +
    `${next.co2Percent.toFixed(1)} percent. However, only ${foundCount} of 3 hydrophone audits were completed, so Echo-7 on bearing ` +
    `114 degrees remains unverified for the next dive team. Transferring redacted recovery handoff.`;
  const handoff = buildRedactedHandoff(next, transcript, rawIdentity);
  return {
    state: next,
    replyText,
    shouldEndCall: true,
    handoff,
    systemEvent: 'DTMF 9: Ending SURFACED_MYSTERY_UNSOLVED — redacted handoff sealed',
  };
}

export function handleDtmf(
  prevState: SubmarineTelemetry,
  digit: string,
  transcript: TranscriptEntry[] = [],
  rawIdentity?: RawExpeditionIdentity
): EngineActionResult {
  const clean = digit.trim();
  if (clean === '1') {
    return executeBallastRelease(prevState, transcript, rawIdentity);
  }
  if (clean === '2') {
    return executeCo2Scrubber(prevState, transcript, rawIdentity);
  }
  if (clean === '3') {
    return executeHydrophonePing(prevState, transcript, undefined, rawIdentity);
  }
  if (clean === '9') {
    return executeRecoveryBeaconLock(prevState, transcript, rawIdentity);
  }

  const next = cloneState(prevState);
  next.statusNote = `Unmapped DTMF relay "${clean}" — use 1 (Ballast), 2 (Scrubber), 3 (Hydrophone), or 9 (Recovery Lock)`;
  return {
    state: next,
    replyText:
      `Relay ${clean} is unassigned on the Trieste-IV bridge panel. Use 1 for auxiliary steel-shot ballast, 2 for the reserve CO2 scrubber, 3 for active hydrophone ping, or 9 to lock the surface recovery beacon.`,
    shouldEndCall: false,
    systemEvent: `DTMF ${clean}: Unassigned relay`,
  };
}

export function handleVoicePrompt(
  prevState: SubmarineTelemetry,
  rawPrompt: string,
  transcript: TranscriptEntry[] = [],
  rawIdentity?: RawExpeditionIdentity
): EngineActionResult {
  const prompt = rawPrompt.trim().toLowerCase();

  if (prevState.ending) {
    return {
      state: cloneState(prevState),
      replyText: 'Acoustic rescue session already concluded and handed off to recovery dispatch.',
      shouldEndCall: false,
    };
  }

  // 1. Surface recovery lock intent
  if (/\b(lock beacon|recovery beacon|end call|handoff|surface recovery|finish rescue)\b/.test(prompt)) {
    return executeRecoveryBeaconLock(prevState, transcript, rawIdentity);
  }

  // 2. Ballast release intent
  if (/\b(ballast|hopper|steel shot|drop weight|electromagnet|buoyancy|ascend)\b/.test(prompt)) {
    return executeBallastRelease(prevState, transcript, rawIdentity);
  }

  // 3. CO2 scrubber intent
  if (/\b(co2|scrubber|lithium|soda.?lime|oxygen|o2|breathe|hypoxia|air)\b/.test(prompt)) {
    return executeCo2Scrubber(prevState, transcript, rawIdentity);
  }

  // 4. Emergency halt downward trim intent (must precede Echo-7 mention!)
  if (/\b(stop|halt|wait|hold|abort|don't descend|do not descend|close trim|trim valve)\b/.test(prompt)) {
    const next = cloneState(prevState);
    next.descentHalted = true;
    next.turn += 1;
    if (!next.scrubberEngaged) {
      next.co2Percent = round1(next.co2Percent + 0.5);
      next.cognitionState = deriveCognitionState(next.co2Percent, false);
    }
    const loss = checkAbyssalLoss(next, transcript, rawIdentity);
    if (loss) return loss;
    next.statusNote = `Trim valve closed at ${next.depthMeters} m — awaiting ballast/scrubber relays`;
    return {
      state: next,
      replyText:
        `Closing the downward trim valve—holding at ${next.depthMeters} meters and ${next.pressureAtm} atmospheres. ` +
        `Cabin CO2 reads ${next.co2Percent.toFixed(1)} percent. Tell me whether to fire auxiliary ballast on relay 1, scrub CO2 on relay 2, or ping Echo-7 on relay 3.`,
      shouldEndCall: false,
      systemEvent: 'Operator voice command halted downward trim',
    };
  }

  // 5. Clue-specific acoustic audit intents
  if (/\b(thermal|vent|fissure|temperature|thermistor|plume|volcanic|doppler|salinity|heat)\b/.test(prompt)) {
    return executeHydrophonePing(prevState, transcript, 'CLUE-02', rawIdentity);
  }
  if (/\b(tether|clock|chronometer|interval|8\.087|west wall|glomar|288|frequency|recovery line)\b/.test(prompt)) {
    return executeHydrophonePing(prevState, transcript, 'CLUE-03', rawIdentity);
  }
  if (/\b(phase|wreck|reflector|echo-?7|ping|hydrophone|sonar|bearing|114|multipath)\b/.test(prompt)) {
    return executeHydrophonePing(prevState, transcript, 'CLUE-01', rawIdentity);
  }

  // 6. General telemetry status report
  const next = cloneState(prevState);
  advanceWatchCycle(next, false);
  const loss = checkAbyssalLoss(next, transcript, rawIdentity);
  if (loss) return loss;

  const found = next.clues.filter((c) => c.discovered).length;
  next.statusNote = `Telemetry check: ${next.depthMeters} m, ${next.pressureAtm} atm, CO2 ${next.co2Percent.toFixed(1)}%, clues ${found}/3`;

  return {
    state: next,
    replyText:
      `Trieste-IV telemetry check: depth ${next.depthMeters} meters, hull pressure ${next.pressureAtm} atmospheres, cabin CO2 ` +
      `${next.co2Percent.toFixed(1)} percent, buoyancy ${next.ballastReleased ? 'positive at plus 420 meters per turn' : 'negative with hopper jammed'}. ` +
      `Hydrophone audits logged: ${found} of 3.`,
    shouldEndCall: false,
    systemEvent: `Voice status telemetry at ${next.depthMeters} m`,
  };
}

export const QUICK_OPERATOR_PROMPTS: Array<{ label: string; prompt: string; target: string }> = [
  {
    label: 'Halt Echo-7 trim',
    prompt: 'Stop descending toward Echo-7 and close the downward trim valve immediately.',
    target: 'Safety',
  },
  {
    label: 'Check thermal plume',
    prompt: 'Read the bottom thermistor and Doppler plume directly beneath Echo-7.',
    target: 'Clue 2',
  },
  {
    label: 'Audit tether clock',
    prompt: 'Compare the 8.087 kHz Glomar Horizon recovery tether clock against Echo-7.',
    target: 'Clue 3',
  },
  {
    label: 'Request status',
    prompt: 'Give me your current depth, hull pressure, and cabin CO2 level.',
    target: 'Telemetry',
  },
];
