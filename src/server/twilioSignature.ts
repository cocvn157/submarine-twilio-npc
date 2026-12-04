import crypto from 'node:crypto';

/**
 * Computes Twilio's X-Twilio-Signature (HMAC-SHA1 base64 over URL + sorted POST params).
 * Reference: https://www.twilio.com/docs/usage/webhooks/webhooks-security
 */
export function computeTwilioSignature(
  authToken: string,
  url: string,
  params: Record<string, string> = {}
): string {
  const keys = Object.keys(params).sort();
  let data = url;
  for (const key of keys) {
    data += key + (params[key] ?? '');
  }
  return crypto.createHmac('sha1', authToken).update(data, 'utf8').digest('base64');
}

/**
 * Timing-safe verification of Twilio's X-Twilio-Signature header.
 */
export function validateTwilioSignature(
  authToken: string,
  url: string,
  params: Record<string, string>,
  receivedSignature: string | undefined
): boolean {
  if (!authToken || !receivedSignature) {
    return false;
  }
  const expected = computeTwilioSignature(authToken, url, params);
  const a = Buffer.from(expected, 'utf8');
  const b = Buffer.from(receivedSignature.trim(), 'utf8');
  if (a.length !== b.length) {
    return false;
  }
  return crypto.timingSafeEqual(a, b);
}
