import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright-core';
import { createSubmarineServer } from '../dist/server/server/app.js';

const CHROME_PATH = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const DEMO_DIR = path.resolve(process.cwd(), 'demo');

async function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

async function run() {
  fs.mkdirSync(DEMO_DIR, { recursive: true });
  const server = createSubmarineServer({
    tokenDelayMs: 55,
    staticDir: path.resolve(process.cwd(), 'dist', 'web'),
  });
  const { baseUrl } = await server.listen(0, '127.0.0.1');
  console.log(`[QA] Live server started at ${baseUrl}`);

  const browser = await chromium.launch({
    executablePath: CHROME_PATH,
    headless: true,
    args: ['--no-sandbox', '--disable-gpu'],
  });

  try {
    // 1. Desktop 1280x720 QA + Hero Screenshot
    const desktopCtx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
    const page = await desktopCtx.newPage();
    const consoleErrors = [];
    const pageErrors = [];
    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text());
    });
    page.on('pageerror', (err) => pageErrors.push(String(err)));

    await page.goto(baseUrl, { waitUntil: 'networkidle' });
    await page.waitForSelector('[data-testid="relay-mode"]');
    await sleep(900);

    const modeText = await page.textContent('[data-testid="relay-mode"]');
    if (!modeText || !modeText.includes('Live ConversationRelay')) {
      throw new Error(`Expected Live ConversationRelay mode, got: ${modeText}`);
    }

    const desktopOverflow = await page.evaluate(() => ({
      scrollWidth: document.documentElement.scrollWidth,
      innerWidth: window.innerWidth,
    }));
    if (desktopOverflow.scrollWidth > desktopOverflow.innerWidth) {
      throw new Error(`Desktop horizontal overflow: ${JSON.stringify(desktopOverflow)}`);
    }

    // Real mid-sentence AbortController barge-in via ESC button
    await page.waitForSelector('[data-testid="barge-in-btn"]:not([disabled])', { timeout: 5000 });
    await page.click('[data-testid="barge-in-btn"]');
    await sleep(450);

    // DTMF 1: Release auxiliary steel-shot ballast (+420 m/turn)
    await page.click('[data-testid="dtmf-1"]');
    await sleep(650);

    // DTMF 2: Engage reserve LiOH/soda-lime CO2 scrubber (CO2 >3.2% -> 0.6%)
    await page.click('[data-testid="dtmf-2"]');
    await sleep(650);

    // DTMF 3: Active Hydrophone Ping #1 (CLUE-01 phase-inverted wreck)
    await page.click('[data-testid="dtmf-3"]');
    await sleep(650);

    // Quick voice prompt -> Thermal plume audit (CLUE-02)
    await page.click('[data-testid="quick-prompt-1"]');
    await sleep(650);

    // DTMF 3: Hydrophone Ping #3 -> Tether clock mismatch (CLUE-03, Echo-7 disproved 3/3)
    await page.click('[data-testid="dtmf-3"]');
    await sleep(1600);

    // Capture crisp 1280x720 desktop hero screenshot showing active ascent & exposed Echo-7
    await page.evaluate(() => window.scrollTo(0, 0));
    await sleep(250);
    const screenshotPath = path.join(DEMO_DIR, 'screenshot.png');
    await page.screenshot({ path: screenshotPath, fullPage: false });
    console.log(`[QA] Saved desktop screenshot to ${screenshotPath}`);

    // Lock Surface Recovery Beacon (DTMF 9) -> SURFACED_VENT_AVOIDED + 16-hex redactionHash
    await page.click('[data-testid="dtmf-9"]');
    await page.waitForSelector('[data-testid="ending-banner"]', { timeout: 10000 });
    const hashText = await page.textContent('[data-testid="redaction-hash"]');
    if (!hashText || !/^[0-9a-f]{16}$/.test(hashText.trim())) {
      throw new Error(`Missing 16-hex SHA-256 redactionHash in ending banner: ${hashText}`);
    }

    await page.click('[data-testid="tab-handoff"]');
    await sleep(200);
    const handoffJson = await page.textContent('[data-testid="handoff-viewer"]');
    if (!handoffJson || !handoffJson.includes('SURFACED_VENT_AVOIDED')) {
      throw new Error('Expected SURFACED_VENT_AVOIDED in handoff viewer');
    }
    if (
      handoffJson.includes('619-555-0148') ||
      handoffJson.includes('CREW-BADGE-4419') ||
      handoffJson.includes('EXP-K19-8842') ||
      handoffJson.includes('WCX-4192')
    ) {
      throw new Error('Raw PII detected inside redacted handoff UI viewer!');
    }

    if (consoleErrors.length > 0 || pageErrors.length > 0) {
      throw new Error(
        `Desktop QA errors: console=${JSON.stringify(consoleErrors)} page=${JSON.stringify(pageErrors)}`
      );
    }
    console.log('[QA] Desktop 1280x720 passed: 0 console errors, 0 page errors, 0 overflow.');
    await desktopCtx.close();

    // 2. Mobile 390x844 QA
    const mobileCtx = await browser.newContext({ viewport: { width: 390, height: 844 } });
    const mPage = await mobileCtx.newPage();
    const mConsoleErrors = [];
    const mPageErrors = [];
    mPage.on('console', (msg) => {
      if (msg.type() === 'error') mConsoleErrors.push(msg.text());
    });
    mPage.on('pageerror', (err) => mPageErrors.push(String(err)));

    await mPage.goto(baseUrl, { waitUntil: 'networkidle' });
    await mPage.waitForSelector('[data-testid="dtmf-1"]');
    await sleep(600);

    const mobileOverflow = await mPage.evaluate(() => ({
      scrollWidth: document.documentElement.scrollWidth,
      innerWidth: window.innerWidth,
    }));
    if (mobileOverflow.scrollWidth > mobileOverflow.innerWidth) {
      throw new Error(`Mobile 390x844 horizontal overflow: ${JSON.stringify(mobileOverflow)}`);
    }

    await mPage.click('[data-testid="dtmf-1"]');
    await sleep(450);

    if (mConsoleErrors.length > 0 || mPageErrors.length > 0) {
      throw new Error(
        `Mobile QA errors: console=${JSON.stringify(mConsoleErrors)} page=${JSON.stringify(mPageErrors)}`
      );
    }
    console.log('[QA] Mobile 390x844 passed: 0 console errors, 0 page errors, 0 overflow.');
    await mobileCtx.close();
  } finally {
    await browser.close();
    await server.close();
  }
}

run().catch((err) => {
  console.error('[QA] FAILED:', err);
  process.exit(1);
});
