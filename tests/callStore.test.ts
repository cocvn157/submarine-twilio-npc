import { describe, expect, it } from 'vitest';
import { CallStore } from '../src/server/callStore.js';
import { buildRedactedHandoff } from '../src/shared/redaction.js';

describe('CallStore session lifecycle and PII scrubbing', () => {
  it('creates and retrieves call records idempotently', () => {
    const store = new CallStore();
    const rec1 = store.createOrGet('CA-STORE-1');
    const rec2 = store.createOrGet('CA-STORE-1');
    expect(rec1).toBe(rec2);
    expect(store.getTotalCount()).toBe(1);
    expect(store.getActiveCount()).toBe(1);
  });

  it('tracks active vs inactive sessions accurately when closed or finalized', () => {
    const store = new CallStore();
    store.createOrGet('CA-A');
    store.createOrGet('CA-B');
    expect(store.getActiveCount()).toBe(2);

    store.markInactive('CA-A');
    expect(store.getActiveCount()).toBe(1);
    expect(store.getTotalCount()).toBe(2);
  });

  it('redacts raw PII before storing transcript entries and wire frames', () => {
    const store = new CallStore();
    const tx = store.appendTranscript(
      'CA-SCRUB',
      'operator',
      'Call +1-619-555-0148 badge CREW-BADGE-4419'
    );
    expect(tx.text).not.toContain('619-555-0148');
    expect(tx.text).not.toContain('CREW-BADGE-4419');
    expect(tx.text).toContain('[REDACTED_PHONE]');
    expect(tx.text).toContain('[REDACTED_BADGE]');

    const wf = store.recordWireFrame('CA-SCRUB', 'inbound', {
      type: 'setup',
      from: '+1-619-555-0148',
      expedition: 'EXP-K19-8842',
    });
    expect(JSON.stringify(wf.payload)).not.toContain('619-555-0148');
    expect(JSON.stringify(wf.payload)).not.toContain('EXP-K19-8842');
  });

  it('bounds transcript and wire frame rings to avoid unbounded memory growth', () => {
    const store = new CallStore();
    for (let i = 0; i < 135; i += 1) {
      store.appendTranscript('CA-BOUND', 'system', `event ${i}`);
      store.recordWireFrame('CA-BOUND', 'outbound', { seq: i });
    }
    const rec = store.get('CA-BOUND');
    expect(rec?.transcript.length).toBeLessThanOrEqual(100);
    expect(rec?.wireFrames.length).toBeLessThanOrEqual(120);
  });

  it('stores redacted handoff, marks call inactive, and exposes redactionHash in summary', () => {
    const store = new CallStore();
    const rec = store.createOrGet('CA-HANDOFF-S');
    rec.state.ending = 'SURFACED_VENT_AVOIDED';
    const handoff = buildRedactedHandoff(rec.state, rec.transcript);
    store.setHandoff('CA-HANDOFF-S', handoff);

    expect(store.getActiveCount()).toBe(0);
    expect(store.getHandoff('CA-HANDOFF-S')?.redactionHash).toBe(handoff.redactionHash);
    const summaries = store.listSummaries();
    expect(summaries[0].hasHandoff).toBe(true);
    expect(summaries[0].redactionHash).toBe(handoff.redactionHash);
  });

  it('returns latest updated record cleanly', () => {
    const store = new CallStore();
    expect(store.getLatestRecord()).toBeUndefined();
    store.createOrGet('CA-OLD');
    store.createOrGet('CA-NEW');
    store.appendTranscript('CA-NEW', 'system', 'latest ping');
    expect(store.getLatestRecord()?.callSid).toBe('CA-NEW');
  });
});
