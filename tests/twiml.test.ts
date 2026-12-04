import { describe, expect, it } from 'vitest';
import { computeTwilioSignature, validateTwilioSignature } from '../src/server/twilioSignature.js';
import {
  buildConversationRelayTwiml,
  buildHandoffTwiml,
  escapeXml,
} from '../src/shared/twiml.js';

describe('Twilio TwiML builder & HMAC-SHA1 signature validation', () => {
  it('builds valid ConversationRelay TwiML with Connect action, dtmfDetection, and interruptible', () => {
    const xml = buildConversationRelayTwiml({
      wsUrl: 'wss://sub.example.com/ws/conversation-relay',
      handoffActionUrl: 'https://sub.example.com/handoff',
    });
    expect(xml).toContain('<?xml version="1.0" encoding="UTF-8"?>');
    expect(xml).toContain('<Connect action="https://sub.example.com/handoff">');
    expect(xml).toContain('<ConversationRelay url="wss://sub.example.com/ws/conversation-relay"');
    expect(xml).toContain('dtmfDetection="true"');
    expect(xml).toContain('interruptible="true"');
    expect(xml).toContain('name="scenario" value="submarine-1962"');
    expect(xml).toContain('name="vessel" value="Trieste-IV"');
  });

  it('escapes special XML characters safely', () => {
    expect(escapeXml(`A & B <C> "D" 'E'`)).toBe('A &amp; B &lt;C&gt; &quot;D&quot; &apos;E&apos;');
  });

  it('builds valid <Say> + <Dial> handoff TwiML for all 3 deterministic endings', () => {
    const xmlBest = buildHandoffTwiml({
      ending: 'SURFACED_VENT_AVOIDED',
      redactionHash: 'abcdef0123456789',
      recoveryDispatchNumber: '+16195550199',
    });
    expect(xmlBest).toContain('<Say');
    expect(xmlBest).toContain('abcdef0123456789');
    expect(xmlBest).toContain('<Dial timeout="20">+16195550199</Dial>');

    const xmlPartial = buildHandoffTwiml({
      ending: 'SURFACED_MYSTERY_UNSOLVED',
      redactionHash: '1111222233334444',
    });
    expect(xmlPartial).toContain('Echo-7 unresolved');
    expect(xmlPartial).toContain('<Dial timeout="20">');

    const xmlLoss = buildHandoffTwiml({
      ending: 'ABYSSAL_LOSS',
      redactionHash: '9999888877776666',
    });
    expect(xmlLoss).toContain('Abyssal rescue alert');
    expect(xmlLoss).toContain('<Dial timeout="20">');
  });

  it('computes and validates Twilio HMAC-SHA1 signatures using sorted params', () => {
    const token = 'test-auth-token-1962';
    const url = 'https://sub.example.com/twiml';
    const params = { To: '+16195550199', From: '+16195550148', CallSid: 'CA12345' };

    const sig = computeTwilioSignature(token, url, params);
    expect(sig.length).toBeGreaterThan(10);
    expect(validateTwilioSignature(token, url, params, sig)).toBe(true);
  });

  it('rejects tampered params, wrong URL, wrong token, or missing signature', () => {
    const token = 'test-auth-token-1962';
    const url = 'https://sub.example.com/twiml';
    const params = { CallSid: 'CA12345', From: '+16195550148' };
    const sig = computeTwilioSignature(token, url, params);

    expect(validateTwilioSignature(token, url, { ...params, CallSid: 'CA99999' }, sig)).toBe(false);
    expect(validateTwilioSignature(token, 'https://other.example.com/twiml', params, sig)).toBe(
      false
    );
    expect(validateTwilioSignature('wrong-token', url, params, sig)).toBe(false);
    expect(validateTwilioSignature(token, url, params, undefined)).toBe(false);
    expect(validateTwilioSignature(token, url, params, 'short')).toBe(false);
  });
});
