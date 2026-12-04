# Submarine 1962 — Bathyscaphe Acoustic-Telephone Rescue Voice NPC

**Track 2: The Voice NPC — Twilio Voice AI Hackathon**

Live interactive bathyscaphe sonar desk: **[https://cocvn157.github.io/submarine-twilio-npc/](https://cocvn157.github.io/submarine-twilio-npc/)**

HD walkthrough demo video (`1280×720`, 30fps H.264): **[submarine-demo.mp4](https://cdn.jsdelivr.net/gh/cocvn157/submarine-twilio-npc@media/submarine-demo.mp4)**

![Submarine 1962 Bathyscaphe Sonar Desk](demo/screenshot.png)

## Overview

**October 18, 1962 — 02:14 UTC, Kermadec Trench Station K-19.** Chief Bathynaut **Dr. Henrik Lind** is trapped inside bathyscaphe *Trieste-IV* at **6,400 meters** under **645 atmospheres** of hydrostatic pressure. His starboard steel-shot ballast hopper is jammed, cabin CO2 is climbing from `1.8%` toward the `5.0%` hypoxia threshold, and an acoustic pulse labeled **`Echo-7`** on bearing `114°` is pulling him deeper toward a `6,800 m` volcanic fissure floor.

You operate the surface UQC underwater acoustic telephone bridged directly into **Twilio ConversationRelay**:

- **Real `AbortController` Mid-Sentence Barge-In (`Esc` / `interrupt`):** Cut Dr. Lind off mid-transmission when CO2 narcosis drives him to open the downward trim valve toward `Echo-7`.
- **DTMF Bathyscaphe Emergency Relays (`1 / 2 / 3 / 9`):**
  - `1` — Trigger Electromagnet Auxiliary Steel-Shot Ballast Release (flips negative buoyancy into controlled `+420 m/turn` ascent, shedding hull pressure cleanly).
  - `2` — Engage Reserve Lithium Hydroxide / Soda-Lime CO2 Scrubber & O2 Bleed (drops cabin CO2 from dangerous `> 3.2%` down to `0.6% < 0.9%`, clearing pilot cognition).
  - `3` — Fire Active Hydrophone Bearing Ping & Echo Phase Comparison (exposes 3 verifiable acoustic contradictions proving `Echo-7` is a sunken steel wreck reflector over an active volcanic fissure rather than the true `8.087 kHz` recovery tether).
  - `9` — Lock Surface Recovery Beacon & End Call (`{ type: "end", handoffData }` + `<Say>` & `<Dial>` TwiML) producing one of three deterministic endings (`SURFACED_VENT_AVOIDED`, `SURFACED_MYSTERY_UNSOLVED`, or `ABYSSAL_LOSS`) with full PII/Callsign/Crew-Badge/Expedition-ID redaction and a 16-hex FIPS 180-4 SHA-256 `redactionHash`.

## Architecture

```
Twilio PSTN / Surface UQC Acoustic Bridge
   │
   ├─► GET / POST /twiml (optional timing-safe HMAC-SHA1 X-Twilio-Signature)
   │      └─► <Connect action="/handoff"><ConversationRelay dtmfDetection="true" interruptible="true" .../>
   │
   ├─► WS /ws/conversation-relay (live Twilio ConversationRelay JSON wire protocol)
   │      ├─ setup      -> initializes Trieste-IV session & streams opening distress call
   │      ├─ interrupt  -> real AbortController.abort() mid-sentence cancellation
   │      ├─ dtmf       -> Bathyscaphe Emergency Relays 1 / 2 / 3 / 9
   │      ├─ prompt     -> natural voice instructions + deterministic engine / optional LLM adapter
   │      └─ end        -> { type: "end", handoffData } with SHA-256 redacted Oceanographic Recovery Handoff
   │
   ├─► WS /ws/ops-feed (real-time redacted wire frames, depth/pressure/CO2 telemetry, barge-in & handoff events)
   ├─► POST /handoff (<Connect action> callback returning <Say> + <Dial> recovery bridge TwiML)
   ├─► GET /api/handoff/:callSid & GET /api/calls & GET /health
   └─► POST /api/outbound-call (optional E.164 Twilio Calls API trigger with zero-key dry-run)
```

### Dual-Mode Frontend (`src/web/`)

- **Live ConversationRelay Mode:** Connects automatically to local `/health`, `/twiml`, `WS /ws/conversation-relay`, and `WS /ws/ops-feed`.
- **Offline Bathyscaphe Simulator Mode (GitHub Pages):** Runs the exact same isomorphic `submarineEngine.ts`, `AbortController` token streamer, and pure-TypeScript FIPS 180-4 SHA-256 `redaction.ts` directly in the browser with zero backend required.

## Quick Start

```bash
npm install
npm run build
npm start
# Open http://127.0.0.1:8787
```

Run the full TypeScript check and Vitest test suite (`62/62` tests including `22` live loopback HTTP + WebSocket integration tests):

```bash
npm run typecheck
npm test
```

## Twilio Live Telephony Deployment

1. Deploy using the included `render.yaml` (or any Node 22+ HTTPS host) and set `PUBLIC_URL`, `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_PHONE_NUMBER`, and `RECOVERY_DISPATCH_NUMBER` (see `.env.example`).
2. Configure your Twilio Voice phone number webhook to `POST https://<your-host>/twiml`.
3. Optionally set `OPENAI_API_KEY` to layer streamed LLM phrasing on top of the deterministic hydrostatic physics engine while preserving exact depth, pressure, CO2, and clue invariants.

## License

MIT — see [LICENSE](LICENSE).
