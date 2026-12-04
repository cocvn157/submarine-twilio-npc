import crypto from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { buildRedactedHandoff, redactText, redactUnknown } from '../src/shared/redaction.js';
import { sha256Hex, sha256Short16 } from '../src/shared/sha256.js';
import { createInitialState, handleDtmf } from '../src/shared/submarineEngine.js';

describe('FIPS 180-4 pure TypeScript SHA-256 & PII redaction', () => {
  it('matches Node crypto SHA-256 on empty string test vector', () => {
    const expected = crypto.createHash('sha256').update('').digest('hex');
    expect(sha256Hex('')).toBe(expected);
    expect(sha256Hex('')).toBe('e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855');
  });

  it('matches Node crypto SHA-256 on "abc" test vector', () => {
    const expected = crypto.createHash('sha256').update('abc').digest('hex');
    expect(sha256Hex('abc')).toBe(expected);
    expect(sha256Hex('abc')).toBe(
      'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad'
    );
  });

  it('matches Node crypto SHA-256 on multi-block (>64 byte) payload', () => {
    const payload =
      'abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq-Trieste-IV-Kermadec-6400m';
    const expected = crypto.createHash('sha256').update(payload, 'utf8').digest('hex');
    expect(sha256Hex(payload)).toBe(expected);
  });

  it('matches Node crypto SHA-256 on UTF-8 non-ASCII characters', () => {
    const payload = 'Trieste-IV 645 atm · Kermadec Trench · +4.8 °C';
    const expected = crypto.createHash('sha256').update(payload, 'utf8').digest('hex');
    expect(sha256Hex(payload)).toBe(expected);
  });

  it('produces 16-hex short digest', () => {
    const short = sha256Short16('submarine-1962');
    expect(short).toMatch(/^[0-9a-f]{16}$/);
    expect(short).toBe(sha256Hex('submarine-1962').slice(0, 16));
  });

  it('redacts phone numbers, badges, expedition IDs, ship callsigns, and emails', () => {
    const raw =
      'Bridge +1-619-555-0148 badge CREW-BADGE-4419 code EXP-K19-8842 callsign WCX-4192 email h.lind@scripps-archive.org';
    const res = redactText(raw);
    expect(res.text).not.toContain('619-555-0148');
    expect(res.text).not.toContain('CREW-BADGE-4419');
    expect(res.text).not.toContain('EXP-K19-8842');
    expect(res.text).not.toContain('WCX-4192');
    expect(res.text).not.toContain('h.lind@scripps-archive.org');
    expect(res.text).toContain('[REDACTED_PHONE]');
    expect(res.text).toContain('[REDACTED_BADGE]');
    expect(res.text).toContain('[REDACTED_EXPEDITION_ID]');
    expect(res.text).toContain('[REDACTED_CALLSIGN]');
    expect(res.text).toContain('[REDACTED_EMAIL]');
    expect(res.counts.PHONE).toBe(1);
    expect(res.counts.BADGE).toBe(1);
    expect(res.counts.EXPEDITION_ID).toBe(1);
    expect(res.counts.CALLSIGN).toBe(1);
    expect(res.counts.EMAIL).toBe(1);
  });

  it('redacts E.164 international phone numbers and alternate callsign formats', () => {
    const res = redactText('Dial +16195550199 for CALLSIGN-NRGH and NV-TRIESTE-4 via OP-DEEP-6400');
    expect(res.text).toContain('[REDACTED_PHONE]');
    expect(res.text).toContain('[REDACTED_CALLSIGN]');
    expect(res.text).toContain('[REDACTED_EXPEDITION_ID]');
    expect(res.text).not.toContain('+16195550199');
  });

  it('recursively redacts nested wire frame objects and arrays', () => {
    const scrubbed = redactUnknown({
      type: 'setup',
      from: '+1-619-555-0148',
      nested: { badge: 'CREW-BADGE-4419', tags: ['WCX-4192', 'safe-tag'] },
    }) as Record<string, unknown>;
    const json = JSON.stringify(scrubbed);
    expect(json).not.toContain('619-555-0148');
    expect(json).not.toContain('CREW-BADGE-4419');
    expect(json).not.toContain('WCX-4192');
    expect(json).toContain('safe-tag');
  });

  it('builds a deterministic redacted Oceanographic Recovery Handoff with zero raw PII leakage', () => {
    let s = createInitialState('CA-REDACT-01');
    s = handleDtmf(s, '1').state;
    s = handleDtmf(s, '2').state;
    s = handleDtmf(s, '3').state;
    s = handleDtmf(s, '3').state;
    s = handleDtmf(s, '3').state;
    s.ending = 'SURFACED_VENT_AVOIDED';
    s.depthMeters = 0;
    s.pressureAtm = 1;

    const transcript = [
      {
        id: 't1',
        speaker: 'operator' as const,
        text: 'Contact bridge +1-619-555-0148 under EXP-K19-8842',
        timestamp: '1962-10-18T02:20:00Z',
      },
    ];

    const h1 = buildRedactedHandoff(s, transcript, {}, '1962-10-18T02:22:00Z');
    const h2 = buildRedactedHandoff(s, transcript, {}, '1962-10-18T02:22:00Z');

    expect(h1.redactionHash).toMatch(/^[0-9a-f]{16}$/);
    expect(h1.redactionHash).toBe(h2.redactionHash);

    const serialized = JSON.stringify(h1);
    expect(serialized).not.toContain('619-555-0148');
    expect(serialized).not.toContain('CREW-BADGE-4419');
    expect(serialized).not.toContain('EXP-K19-8842');
    expect(serialized).not.toContain('WCX-4192');
    expect(serialized).not.toContain('scripps-archive.org');
    expect(h1.redactedContact.tenderPhone).toBe('[REDACTED_PHONE]');
    expect(h1.redactedContact.crewBadge).toBe('[REDACTED_BADGE]');
    expect(h1.redactedContact.expeditionCode).toBe('[REDACTED_EXPEDITION_ID]');
    expect(h1.redactedContact.radioCallsign).toBe('[REDACTED_CALLSIGN]');
    expect(h1.redactedContact.scienceOfficerEmail).toBe('[REDACTED_EMAIL]');
  });

  it('changes redactionHash whenever ending or verified clues change', () => {
    const s1 = createInitialState('CA-HASH-DIFF');
    s1.ending = 'SURFACED_MYSTERY_UNSOLVED';
    const s2 = createInitialState('CA-HASH-DIFF');
    s2.ending = 'SURFACED_VENT_AVOIDED';

    const h1 = buildRedactedHandoff(s1, [], {}, '1962-10-18T02:25:00Z');
    const h2 = buildRedactedHandoff(s2, [], {}, '1962-10-18T02:25:00Z');
    expect(h1.redactionHash).not.toBe(h2.redactionHash);
  });
});
