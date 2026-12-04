import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { chromium } from 'playwright-core';
import { createSubmarineServer } from '../dist/server/server/app.js';

const CHROME_PATH = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const DEMO_DIR = path.resolve(process.cwd(), 'demo');
const OUT_MP4 = path.join(DEMO_DIR, 'submarine-demo.mp4');

async function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

async function run() {
  fs.mkdirSync(DEMO_DIR, { recursive: true });
  const tmpVideoDir = fs.mkdtempSync(path.join(os.tmpdir(), 'submarine-demo-'));

  const server = createSubmarineServer({
    tokenDelayMs: 52,
    staticDir: path.resolve(process.cwd(), 'dist', 'web'),
  });
  const { baseUrl } = await server.listen(0, '127.0.0.1');
  console.log(`[VIDEO] Live server started at ${baseUrl}`);

  const browser = await chromium.launch({
    executablePath: CHROME_PATH,
    headless: true,
    args: ['--no-sandbox'],
  });

  let rawWebmPath = '';

  try {
    const context = await browser.newContext({
      viewport: { width: 1280, height: 720 },
      recordVideo: {
        dir: tmpVideoDir,
        size: { width: 1280, height: 720 },
      },
    });

    const page = await context.newPage();
    const video = page.video();

    // Scene 1 (0 - 2.8s): Live ConversationRelay opens, Dr. Henrik Lind streams 6,400m Echo-7 distress
    await page.goto(baseUrl, { waitUntil: 'networkidle' });
    await page.waitForSelector('[data-testid="barge-in-btn"]:not([disabled])', { timeout: 6000 });
    await sleep(2200);

    // Scene 2 (2.8 - 5.0s): Real AbortController mid-sentence barge-in via ESC key
    await page.keyboard.press('Escape');
    await sleep(1900);

    // Scene 3 (5.0 - 8.0s): DTMF 1 -> Release auxiliary steel-shot ballast (+420 m/turn, CO2 climbs > 3.2%)
    await page.click('[data-testid="dtmf-1"]');
    await sleep(2700);

    // Scene 4 (8.0 - 11.0s): DTMF 2 -> Engage reserve LiOH/soda-lime CO2 scrubber (CO2 drops 3.4% -> 0.6%)
    await page.click('[data-testid="dtmf-2"]');
    await sleep(2700);

    // Scene 5 (11.0 - 13.8s): DTMF 3 -> Active Hydrophone Ping #1 (CLUE-01 phase-inverted wreck reflection)
    await page.click('[data-testid="dtmf-3"]');
    await sleep(2600);

    // Scene 6 (13.8 - 16.5s): Voice prompt -> Check thermal plume beneath Echo-7 (CLUE-02 volcanic fissure)
    await page.click('[data-testid="quick-prompt-1"]');
    await sleep(2500);

    // Scene 7 (16.5 - 19.2s): DTMF 3 -> Tether clock mismatch (CLUE-03, Echo-7 disproved 3/3, west tether locked)
    await page.click('[data-testid="dtmf-3"]');
    await sleep(2500);

    // Scene 8 (19.2 - 22.0s): DTMF 9 -> Lock Surface Recovery Beacon -> Trieste-IV ascends to 0 m (SURFACED_VENT_AVOIDED)
    await page.click('[data-testid="dtmf-9"]');
    await page.waitForSelector('[data-testid="ending-banner"]', { timeout: 12000 });
    await sleep(2200);

    // Scene 9 (22.0 - 25.0s): Inspect PII-Redacted Oceanographic Recovery Handoff & TwiML Webhook
    await page.click('[data-testid="tab-handoff"]');
    await page.locator('[data-testid="handoff-viewer"]').scrollIntoViewIfNeeded();
    await sleep(1800);

    await page.click('[data-testid="tab-twiml"]');
    await sleep(1200);

    await context.close();
    rawWebmPath = await video.path();
    console.log(`[VIDEO] Captured raw WebM at ${rawWebmPath}`);
  } finally {
    await browser.close();
    await server.close();
  }

  // Quiet / Low-CPU H.264 encode: 1280x720 30fps +faststart with -preset veryfast -threads 2
  execFileSync(
    'ffmpeg',
    [
      '-y',
      '-i',
      rawWebmPath,
      '-vf',
      'scale=1280:720:force_original_aspect_ratio=decrease,pad=1280:720:(ow-iw)/2:(oh-ih)/2,fps=30',
      '-c:v',
      'libx264',
      '-preset',
      'veryfast',
      '-threads',
      '2',
      '-crf',
      '21',
      '-pix_fmt',
      'yuv420p',
      '-movflags',
      '+faststart',
      '-an',
      OUT_MP4,
    ],
    { stdio: 'inherit' }
  );

  const probe = execFileSync(
    'ffprobe',
    [
      '-v',
      'error',
      '-select_streams',
      'v:0',
      '-show_entries',
      'stream=codec_name,width,height,r_frame_rate:format=duration,size',
      '-of',
      'json',
      OUT_MP4,
    ],
    { encoding: 'utf8' }
  );
  console.log('[VIDEO] ffprobe verification:', probe);

  try {
    fs.rmSync(tmpVideoDir, { recursive: true, force: true });
  } catch {
    // ignore cleanup errors
  }
}

run().catch((err) => {
  console.error('[VIDEO] FAILED:', err);
  process.exit(1);
});
