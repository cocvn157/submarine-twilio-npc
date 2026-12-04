import path from 'node:path';
import { createSubmarineServer } from './app.js';

const port = Number(process.env.PORT || 8787);
const host = process.env.HOST || '0.0.0.0';
const staticDir = path.resolve(process.cwd(), 'dist', 'web');

const instance = createSubmarineServer({
  publicUrl: process.env.PUBLIC_URL,
  twilioAccountSid: process.env.TWILIO_ACCOUNT_SID,
  twilioAuthToken: process.env.TWILIO_AUTH_TOKEN,
  twilioPhoneNumber: process.env.TWILIO_PHONE_NUMBER,
  validateSignature: process.env.TWILIO_VALIDATE_SIGNATURE !== 'false',
  recoveryDispatchNumber: process.env.RECOVERY_DISPATCH_NUMBER,
  voice: process.env.CONVERSATION_RELAY_VOICE,
  transcriptionProvider: process.env.CONVERSATION_RELAY_TRANSCRIPTION_PROVIDER,
  speechModel: process.env.CONVERSATION_RELAY_SPEECH_MODEL,
  openaiApiKey: process.env.OPENAI_API_KEY,
  openaiBaseUrl: process.env.OPENAI_BASE_URL,
  openaiModel: process.env.OPENAI_MODEL,
  tokenDelayMs: Number(process.env.TOKEN_DELAY_MS || 45),
  staticDir,
});

instance.listen(port, host).then(({ baseUrl, wsUrl }) => {
  console.log(`[Submarine 1962] Bathyscaphe ConversationRelay server listening at ${baseUrl}`);
  console.log(`[Submarine 1962] TwiML Webhook:        ${baseUrl}/twiml`);
  console.log(`[Submarine 1962] ConversationRelay WS: ${wsUrl}`);
  console.log(`[Submarine 1962] Ops Telemetry Feed:   ${wsUrl.replace('/ws/conversation-relay', '/ws/ops-feed')}`);
});
