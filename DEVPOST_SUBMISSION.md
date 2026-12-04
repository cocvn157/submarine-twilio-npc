# Submarine 1962 — Devpost Submission

- **Hackathon:** Twilio Voice AI Hackathon (`$30,000` cash prize pool)
- **Track:** Track 2 — The Voice NPC
- **Project Name:** Submarine 1962
- **Tagline:** Talk down a 1962 bathyscaphe pilot trapped at 6,400 m over Twilio ConversationRelay using live barge-in, DTMF ballast/scrubber/hydrophone relays, and redacted recovery handoffs.
- **Repository:** `https://github.com/cocvn157/submarine-twilio-npc`
- **Live Interactive Demo:** `https://cocvn157.github.io/submarine-twilio-npc/`
- **HD Demo Video (MP4):** `https://cdn.jsdelivr.net/gh/cocvn157/submarine-twilio-npc@media/submarine-demo.mp4`

## Inspiration

Real underwater acoustic telephones (UQC) used on early 1960s bathyscaphes like *Trieste* carried only narrowband voice and coded relay tones across six kilometers of ocean column. When cabin CO2 rises or multipath canyon echoes spoof a surface recovery transponder, a calm voice operator has seconds to interrupt the pilot mid-sentence, operate ballast and air-scrubbing relays, and audit raw sonar physics before hull pressure or hypoxia turns fatal. **Twilio ConversationRelay**—with sub-second barge-in interrupts, DTMF tone detection, bidirectional WebSocket token streaming, and structured `<Connect action="/handoff">` call transfers—is a natural match for high-stakes voice NPC drama grounded in deterministic physics.

## What It Does

**Submarine 1962** places the caller at the surface UQC sonar desk aboard *R/V Glomar Horizon* on **October 18, 1962**, talking directly to **Dr. Henrik Lind** inside bathyscaphe *Trieste-IV* (`6,400 m`, `645 atm`, cabin CO2 rising from `1.8%` toward `5.0%`, starboard steel-shot hopper jammed):

1. **Real `AbortController` Mid-Sentence Barge-In (`Esc` / `interrupt`):** When Dr. Lind begins descending toward the phantom `Echo-7` beacon (`bearing 114°`), interrupting him immediately aborts the active ConversationRelay token generator and closes his downward trim valve.
2. **DTMF Bathyscaphe Control Relays (`1 / 2 / 3 / 9`):**
   - `1` fires the electromagnet auxiliary steel-shot ballast release, flipping buoyancy from negative (`-140 m/turn`) into controlled `+420 m/turn` ascent and shedding hydrostatic pressure.
   - `2` engages the reserve lithium hydroxide / soda-lime CO2 scrubber & O2 bleed, dropping cabin CO2 from `> 3.2%` hypoxia warning down to `0.6%` (`< 0.9%`) and clearing Dr. Lind's cognition.
   - `3` fires active hydrophone bearing pings exposing three verifiable acoustic contradictions (`CLUE-01` 180° phase-inverted metallic wreck reflection, `CLUE-02` `+4.8 °C` hydrothermal plume Doppler shear over the `6,800 m` volcanic fissure, and `CLUE-03` `8.087 kHz` `2.00 s` surface tether clock mismatch).
   - `9` locks the surface recovery beacon, completes the surface rendezvous at `0 m` (`1 atm`), emits `{ type: "end", handoffData }` into `<Say>` + `<Dial>` TwiML, and seals one of three deterministic endings (`SURFACED_VENT_AVOIDED`, `SURFACED_MYSTERY_UNSOLVED`, or `ABYSSAL_LOSS`).
3. **PII / Expedition-ID Redaction & Cryptographic Audit Digest:** Phone numbers, crew badge IDs, expedition codes, radio callsigns, and emails are scrubbed across all transcripts, WebSocket ops-feed frames, and handoffs before computing a deterministic 16-hex FIPS 180-4 SHA-256 `redactionHash`.

## How We Built It

- **Backend (`src/server/`):** Native Node.js HTTP + `ws` server implementing `GET/POST /twiml` (with optional timing-safe HMAC-SHA1 `X-Twilio-Signature` validation), `WS /ws/conversation-relay` (real `AbortController` mid-sentence token streaming, DTMF `1/2/3/9`, prompt handling, `end` handoff), `WS /ws/ops-feed`, `POST /handoff`, `GET /api/handoff/:callSid`, `GET /api/calls`, `GET /health`, and `POST /api/outbound-call`.
- **Isomorphic Core (`src/shared/`):** Pure TypeScript deterministic hydrostatic/buoyancy/CO2 physics engine (`submarineEngine.ts`), pure TypeScript FIPS 180-4 SHA-256 (`sha256.ts`), regex + structured redactor (`redaction.ts`), and XML-safe TwiML builder (`twiml.ts`).
- **Abyssal Sonar Desk UI (`src/web/`):** React 19 + Vite interface crafted with a deep-ocean bathymetric instrumentation palette (`#091118`, `#101C26`, Bathymetric Cyan `#06B6D4`, Hydrostatic Amber `#F59E0B`, Thermal Coral `#EF4444`, Safe Ascent Emerald `#10B981`), bundled `IBM Plex Sans` & `IBM Plex Mono` (`tabular-nums`), live SVG Vertical Bathymetric Trench Cross-Section, DTMF brass switch deck, 3-clue hydrophone audit ledger, and live Protocol Inspector (`Wire frames`, `Redacted handoff`, `TwiML webhook`). Automatically runs live over WebSockets locally and falls back cleanly to the isomorphic browser simulator on GitHub Pages.

## Verification & Testing

- **TypeScript:** `npx tsc --noEmit` — `0` errors.
- **Automated Tests:** `62/62` Vitest tests passing across `5` suites, including `22` live loopback HTTP + WebSocket `/ws/conversation-relay` & `/ws/ops-feed` integration tests covering real `AbortController` mid-sentence barge-in, DTMF `1/2/3/9`, all 3 deterministic endings, HMAC-SHA1 signature validation, and redacted handoff persistence.
- **Browser QA:** Automated Playwright Chromium verification at `1280×720` desktop and `390×844` mobile — `0` console errors, `0` page errors, `0` horizontal overflow.
