import { tokenizeForStreaming } from '../shared/submarineEngine.js';
import type { SubmarineTelemetry } from '../shared/types.js';

export interface LlmAdapterConfig {
  apiKey?: string;
  baseUrl?: string;
  model?: string;
  tokenDelayMs?: number;
}

export function abortableSleep(ms: number, signal: AbortSignal): Promise<boolean> {
  if (signal.aborted) {
    return Promise.resolve(false);
  }
  if (ms <= 0) {
    return Promise.resolve(true);
  }
  return new Promise<boolean>((resolve) => {
    const onAbort = () => {
      clearTimeout(timer);
      resolve(false);
    };
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort);
      resolve(true);
    }, ms);
    signal.addEventListener('abort', onAbort, { once: true });
  });
}

/**
 * Streams NPC voice tokens with real AbortSignal cancellation.
 * Uses optional OpenAI-compatible streaming when OPENAI_API_KEY is configured,
 * and falls back deterministically to zero-key tokenized speech.
 */
export async function* streamNpcReply(
  deterministicText: string,
  state: SubmarineTelemetry,
  userInput: string,
  signal: AbortSignal,
  config: LlmAdapterConfig = {}
): AsyncGenerator<string, void, void> {
  const tokenDelayMs = config.tokenDelayMs ?? 45;

  if (config.apiKey && config.apiKey.trim().length > 0) {
    const baseUrl = (config.baseUrl || 'https://api.openai.com/v1').replace(/\/+$/, '');
    const model = config.model || 'gpt-4o-mini';
    try {
      const response = await fetch(`${baseUrl}/chat/completions`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${config.apiKey}`,
        },
        signal,
        body: JSON.stringify({
          model,
          stream: true,
          max_tokens: 130,
          temperature: 0.35,
          messages: [
            {
              role: 'system',
              content:
                `You are Dr. Henrik Lind inside bathyscaphe Trieste-IV on October 18, 1962 in the Kermadec Trench. ` +
                `Current verified telemetry: depth ${state.depthMeters} m, pressure ${state.pressureAtm} atm, CO2 ${state.co2Percent.toFixed(1)}%, ` +
                `ballastReleased=${state.ballastReleased}, scrubberEngaged=${state.scrubberEngaged}, clues=${state.clues.filter((c) => c.discovered).length}/3. ` +
                `Rephrase the required factual report concisely in 2 short spoken sentences for underwater radio without inventing numbers. ` +
                `Required facts: ${deterministicText}`,
            },
            {
              role: 'user',
              content: userInput || 'Report bathyscaphe status.',
            },
          ],
        }),
      });

      if (response.ok && response.body) {
        const reader = response.body.getReader();
        const decoder = new TextDecoder();
        let buffer = '';
        let yieldedAny = false;

        while (!signal.aborted) {
          const { value, done } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          const lines = buffer.split('\n');
          buffer = lines.pop() ?? '';

          for (const line of lines) {
            const trimmed = line.trim();
            if (!trimmed.startsWith('data:')) continue;
            const payload = trimmed.slice(5).trim();
            if (payload === '[DONE]') {
              return;
            }
            try {
              const parsed = JSON.parse(payload) as {
                choices?: Array<{ delta?: { content?: string } }>;
              };
              const delta = parsed.choices?.[0]?.delta?.content;
              if (delta) {
                yieldedAny = true;
                yield delta;
              }
            } catch {
              // ignore non-JSON SSE keepalive
            }
          }
        }
        if (yieldedAny || signal.aborted) {
          return;
        }
      }
    } catch {
      if (signal.aborted) {
        return;
      }
      // Fall through cleanly to deterministic zero-key streaming
    }
  }

  const tokens = tokenizeForStreaming(deterministicText);
  for (let i = 0; i < tokens.length; i += 1) {
    if (signal.aborted) {
      return;
    }
    yield tokens[i];
    if (i < tokens.length - 1) {
      const ok = await abortableSleep(tokenDelayMs, signal);
      if (!ok || signal.aborted) {
        return;
      }
    }
  }
}
