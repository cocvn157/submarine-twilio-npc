import { describe, expect, it } from 'vitest';
import {
  CONTROLLED_ASCENT_RATE,
  FATAL_CO2_PERCENT,
  FISSURE_CRUSH_DEPTH_METERS,
  INITIAL_DEPTH_METERS,
  SCRUBBED_CO2_PERCENT,
  computePressureAtm,
  createInitialState,
  getOpeningTransmission,
  handleDtmf,
  handleInterrupt,
  handleVoicePrompt,
  tokenizeForStreaming,
} from '../src/shared/submarineEngine.js';

describe('submarineEngine hydrostatic physics & mystery state machine', () => {
  it('initializes Trieste-IV at 6,400 m, 645 atm, 1.8% CO2, negative jammed buoyancy', () => {
    const state = createInitialState('CA-INIT-01');
    expect(state.depthMeters).toBe(INITIAL_DEPTH_METERS);
    expect(state.pressureAtm).toBe(645);
    expect(state.co2Percent).toBe(1.8);
    expect(state.buoyancyState).toBe('NEGATIVE_JAMMED');
    expect(state.ascentRateMPerTurn).toBe(-140);
    expect(state.ballastReleased).toBe(false);
    expect(state.scrubberEngaged).toBe(false);
    expect(state.clues).toHaveLength(3);
    expect(state.clues.every((c) => !c.discovered)).toBe(true);
    expect(state.ending).toBeNull();
  });

  it('computes accurate hydrostatic pressure across ocean strata', () => {
    expect(computePressureAtm(0)).toBe(1);
    expect(computePressureAtm(1000)).toBe(102);
    expect(computePressureAtm(3200)).toBe(323);
    expect(computePressureAtm(6400)).toBe(645);
    expect(computePressureAtm(6800)).toBe(685);
    expect(computePressureAtm(-50)).toBe(1);
  });

  it('generates opening distress transmission referencing depth, pressure, CO2, and Echo-7', () => {
    const state = createInitialState('CA-OPEN-01');
    const opening = getOpeningTransmission(state);
    expect(opening).toContain('6400 meters');
    expect(opening).toContain('645 atmospheres');
    expect(opening).toContain('1.8 percent');
    expect(opening).toContain('Echo-7');
  });

  it('handles mid-sentence barge-in interrupt by halting downward trim and counting interrupts', () => {
    const s0 = createInitialState('CA-INT-01');
    const s1 = handleInterrupt(s0, 'I am opening the trim valve now to descend toward');
    expect(s1.bargeInCount).toBe(1);
    expect(s1.descentHalted).toBe(true);
    expect(s1.depthMeters).toBe(6400);
    const s2 = handleInterrupt(s1, 'Second interrupt');
    expect(s2.bargeInCount).toBe(2);
  });

  it('DTMF 1 releases auxiliary steel-shot ballast, flips buoyancy to +420 m/turn, sheds pressure, and elevates un-scrubbed CO2 > 3.2%', () => {
    const s0 = createInitialState('CA-DTMF-1');
    const r1 = handleDtmf(s0, '1');
    expect(r1.state.ballastReleased).toBe(true);
    expect(r1.state.buoyancyState).toBe('POSITIVE_ASCENT');
    expect(r1.state.ascentRateMPerTurn).toBe(CONTROLLED_ASCENT_RATE);
    expect(r1.state.depthMeters).toBe(6400 - 420);
    expect(r1.state.pressureAtm).toBe(computePressureAtm(5980));
    expect(r1.state.co2Percent).toBeGreaterThan(3.2);
    expect(r1.state.cognitionState).toBe('HYPOXIC_CONFUSION');
    expect(r1.shouldEndCall).toBe(false);
  });

  it('DTMF 2 engages reserve LiOH/soda-lime scrubber, dropping CO2 from > 3.2% down to < 0.9% and clearing cognition', () => {
    const s0 = createInitialState('CA-DTMF-2');
    const r1 = handleDtmf(s0, '1');
    expect(r1.state.co2Percent).toBeGreaterThan(3.2);

    const r2 = handleDtmf(r1.state, '2');
    expect(r2.state.scrubberEngaged).toBe(true);
    expect(r2.state.co2Percent).toBe(SCRUBBED_CO2_PERCENT);
    expect(r2.state.co2Percent).toBeLessThan(0.9);
    expect(r2.state.cognitionState).toBe('CLEAR');
    expect(r2.state.depthMeters).toBe(6400 - 840);
    expect(r2.state.pressureAtm).toBe(computePressureAtm(5560));
  });

  it('DTMF 2 pressed before DTMF 1 still scrubs CO2 cleanly and keeps CO2 low during subsequent ballast drop', () => {
    const s0 = createInitialState('CA-DTMF-2-FIRST');
    const r1 = handleDtmf(s0, '2');
    expect(r1.state.scrubberEngaged).toBe(true);
    expect(r1.state.co2Percent).toBe(0.6);

    const r2 = handleDtmf(r1.state, '1');
    expect(r2.state.ballastReleased).toBe(true);
    expect(r2.state.co2Percent).toBeLessThan(0.9);
    expect(r2.state.cognitionState).toBe('CLEAR');
  });

  it('DTMF 3 sequentially uncovers all 3 hydrophone clues and exposes Echo-7 phantom reflector', () => {
    let s = createInitialState('CA-DTMF-3');
    s = handleDtmf(s, '1').state;
    s = handleDtmf(s, '2').state;

    const p1 = handleDtmf(s, '3');
    expect(p1.clueUnlocked).toBe('CLUE-01');
    expect(p1.state.lastPingBearingDeg).toBe(114);
    expect(p1.state.echo7Exposed).toBe(false);

    const p2 = handleDtmf(p1.state, '3');
    expect(p2.clueUnlocked).toBe('CLUE-02');
    expect(p2.state.lastPingBearingDeg).toBe(114);
    expect(p2.state.echo7Exposed).toBe(false);

    const p3 = handleDtmf(p2.state, '3');
    expect(p3.clueUnlocked).toBe('CLUE-03');
    expect(p3.state.lastPingBearingDeg).toBe(288);
    expect(p3.state.echo7Exposed).toBe(true);
    expect(p3.state.trueTetherLocked).toBe(true);
    expect(p3.state.clues.every((c) => c.discovered)).toBe(true);

    const p4 = handleDtmf(p3.state, '3');
    expect(p4.clueUnlocked).toBeUndefined();
    expect(p4.replyText).toContain('288 degrees');
  });

  it('reaches deterministic ending SURFACED_VENT_AVOIDED when ballast, scrubber, and 3/3 clues precede DTMF 9', () => {
    let s = createInitialState('CA-END-BEST');
    s = handleInterrupt(s, 'opening');
    s = handleDtmf(s, '1').state;
    s = handleDtmf(s, '2').state;
    s = handleDtmf(s, '3').state;
    s = handleDtmf(s, '3').state;
    s = handleDtmf(s, '3').state;

    const end = handleDtmf(s, '9');
    expect(end.shouldEndCall).toBe(true);
    expect(end.state.ending).toBe('SURFACED_VENT_AVOIDED');
    expect(end.state.depthMeters).toBe(0);
    expect(end.state.pressureAtm).toBe(1);
    expect(end.state.buoyancyState).toBe('SURFACED');
    expect(end.handoff).toBeDefined();
    expect(end.handoff?.ending).toBe('SURFACED_VENT_AVOIDED');
    expect(end.handoff?.cluesVerified).toBe(3);
    expect(end.handoff?.redactionHash).toMatch(/^[0-9a-f]{16}$/);
  });

  it('reaches deterministic ending SURFACED_MYSTERY_UNSOLVED when surfaced without all 3 hydrophone audits', () => {
    let s = createInitialState('CA-END-PARTIAL');
    s = handleDtmf(s, '1').state;
    s = handleDtmf(s, '2').state;
    s = handleDtmf(s, '3').state; // only 1/3 clues

    const end = handleDtmf(s, '9');
    expect(end.shouldEndCall).toBe(true);
    expect(end.state.ending).toBe('SURFACED_MYSTERY_UNSOLVED');
    expect(end.state.depthMeters).toBe(0);
    expect(end.state.pressureAtm).toBe(1);
    expect(end.handoff?.cluesVerified).toBe(1);
    expect(end.handoff?.echo7Exposed).toBe(false);
  });

  it('reaches deterministic ending ABYSSAL_LOSS when DTMF 9 fires without ballast release or CO2 scrub', () => {
    const s0 = createInitialState('CA-END-LOSS-1');
    const end = handleDtmf(s0, '9');
    expect(end.shouldEndCall).toBe(true);
    expect(end.state.ending).toBe('ABYSSAL_LOSS');
    expect(end.state.buoyancyState).toBe('FISSURE_BREACH');
    expect(end.handoff?.ending).toBe('ABYSSAL_LOSS');
  });

  it('reaches ABYSSAL_LOSS if DTMF 9 fires with ballast released but scrubber never engaged', () => {
    let s = createInitialState('CA-END-LOSS-NOSCRUB');
    s = handleDtmf(s, '1').state;
    const end = handleDtmf(s, '9');
    expect(end.shouldEndCall).toBe(true);
    expect(end.state.ending).toBe('ABYSSAL_LOSS');
  });

  it('triggers ABYSSAL_LOSS when un-scrubbed cabin CO2 reaches fatal 5.0% hypoxia threshold', () => {
    let s = createInitialState('CA-LOSS-CO2');
    s = handleInterrupt(s, 'halt descent so depth stays safe while CO2 climbs');
    let res = handleVoicePrompt(s, 'status');
    for (let i = 0; i < 6 && !res.shouldEndCall; i += 1) {
      res = handleVoicePrompt(res.state, 'give me status report');
    }
    expect(res.shouldEndCall).toBe(true);
    expect(res.state.ending).toBe('ABYSSAL_LOSS');
    expect(res.state.co2Percent).toBeGreaterThanOrEqual(FATAL_CO2_PERCENT);
    expect(res.handoff?.ending).toBe('ABYSSAL_LOSS');
  });

  it('triggers ABYSSAL_LOSS when un-halted negative buoyancy sinks Trieste-IV to 6,800 m fissure floor', () => {
    let s = createInitialState('CA-LOSS-DEPTH');
    // Scrub CO2 first so only depth breach triggers loss
    s = handleDtmf(s, '2').state; // 6540 m
    let res = handleVoicePrompt(s, 'status'); // 6680 m
    expect(res.shouldEndCall).toBe(false);
    res = handleVoicePrompt(res.state, 'status'); // 6800 m -> breach
    expect(res.shouldEndCall).toBe(true);
    expect(res.state.depthMeters).toBe(FISSURE_CRUSH_DEPTH_METERS);
    expect(res.state.ending).toBe('ABYSSAL_LOSS');
  });

  it('supports natural voice prompts for thermal plume (CLUE-02), tether clock (CLUE-03), and phase echo (CLUE-01)', () => {
    let s = createInitialState('CA-VOICE-CLUES');
    s = handleDtmf(s, '1').state;
    s = handleDtmf(s, '2').state;

    const r2 = handleVoicePrompt(s, 'Check the bottom thermistor and volcanic thermal plume');
    expect(r2.clueUnlocked).toBe('CLUE-02');

    const r3 = handleVoicePrompt(r2.state, 'Audit the 8.087 kHz Glomar Horizon recovery tether clock');
    expect(r3.clueUnlocked).toBe('CLUE-03');

    const r1 = handleVoicePrompt(r3.state, 'Ping Echo-7 to check metallic phase reflection');
    expect(r1.clueUnlocked).toBe('CLUE-01');
    expect(r1.state.echo7Exposed).toBe(true);
  });

  it('handles voice commands for halting descent, ballast release, CO2 scrubber, and beacon lock', () => {
    let s = createInitialState('CA-VOICE-OPS');
    const halt = handleVoicePrompt(s, 'Stop descending toward Echo-7 right now');
    expect(halt.state.descentHalted).toBe(true);

    const ballast = handleVoicePrompt(halt.state, 'Fire the steel shot ballast electromagnet');
    expect(ballast.state.ballastReleased).toBe(true);

    const scrub = handleVoicePrompt(ballast.state, 'Engage lithium CO2 scrubber and oxygen bleed');
    expect(scrub.state.scrubberEngaged).toBe(true);
    expect(scrub.state.co2Percent).toBeLessThan(0.9);

    const lock = handleVoicePrompt(scrub.state, 'Lock recovery beacon and end call');
    expect(lock.shouldEndCall).toBe(true);
    expect(lock.state.ending).toBe('SURFACED_MYSTERY_UNSOLVED');
  });

  it('gracefully handles unmapped DTMF digits without mutating physics', () => {
    const s0 = createInitialState('CA-UNMAPPED');
    const r = handleDtmf(s0, '7');
    expect(r.shouldEndCall).toBe(false);
    expect(r.state.depthMeters).toBe(6400);
    expect(r.replyText).toContain('Relay 7 is unassigned');
  });

  it('remains idempotent after ending is reached', () => {
    let s = createInitialState('CA-POST-END');
    s = handleDtmf(s, '1').state;
    s = handleDtmf(s, '2').state;
    const end = handleDtmf(s, '9');
    expect(end.state.ending).toBe('SURFACED_MYSTERY_UNSOLVED');

    const afterDtmf = handleDtmf(end.state, '1');
    expect(afterDtmf.shouldEndCall).toBe(false);
    expect(afterDtmf.state.depthMeters).toBe(0);

    const afterPrompt = handleVoicePrompt(end.state, 'check status');
    expect(afterPrompt.shouldEndCall).toBe(false);
  });

  it('tokenizes replies cleanly into streaming chunks without dropping text', () => {
    const text = 'Electromagnet auxiliary ballast release fired at 6400 meters.';
    const tokens = tokenizeForStreaming(text);
    expect(tokens.length).toBeGreaterThan(2);
    expect(tokens.join('')).toBe(text);
  });
});
