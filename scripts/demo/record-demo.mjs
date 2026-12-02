// Walks through the demo in a real browser.
//
//   node scripts/demo/record-demo.mjs          record demo/demo.webm (+ .mp4 if ffmpeg exists)
//   node scripts/demo/record-demo.mjs --check  only check every page loads without errors
//
// Needs the dev server on http://127.0.0.1:3000 (npm run web) and
// Playwright: npm install --no-save playwright && npx playwright install chromium

import { chromium } from 'playwright';
import { mkdirSync, renameSync, existsSync } from 'node:fs';
import { execFileSync } from 'node:child_process';

const BASE = process.env.DEMO_URL ?? 'http://127.0.0.1:3000';
const TRIP = process.env.DEMO_TRIP ?? 'trip-learn-french-and-ski';
const CHECK = process.argv.includes('--check');
const OUT = 'demo';

const pages = [
  { name: 'home', path: '/' },
  { name: 'trip', path: `/trips/${TRIP}` },
  { name: 'coverage', path: `/trips/${TRIP}/coverage` },
  { name: 'conditions', path: `/trips/${TRIP}/conditions` },
];

const pause = (page, ms) => (CHECK ? Promise.resolve() : page.waitForTimeout(ms));

async function scrollSlowly(page, total, step = 120) {
  for (let y = 0; y < total; y += step) {
    await page.mouse.wheel(0, step);
    await pause(page, 140);
  }
}

async function main() {
  mkdirSync(OUT, { recursive: true });
  const browser = await chromium.launch();
  const context = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    ...(CHECK ? {} : { recordVideo: { dir: OUT, size: { width: 1440, height: 900 } } }),
  });
  const page = await context.newPage();
  const problems = [];
  page.on('console', (m) => { if (m.type() === 'error') problems.push(`console: ${m.text()}`); });
  page.on('pageerror', (e) => problems.push(`page error: ${e.message}`));

  for (const p of pages) {
    const res = await page.goto(BASE + p.path, { waitUntil: 'networkidle' });
    const status = res?.status() ?? 0;
    if (status >= 400) problems.push(`${p.path}: HTTP ${status}`);
    console.log(`${p.name}: HTTP ${status}`);
    await pause(page, 2500);

    if (p.name === 'coverage') {
      const gap = page.locator('button[aria-label$=": gap"]').first();
      if (await gap.count()) {
        await gap.scrollIntoViewIfNeeded();
        await pause(page, 800);
        await gap.click();
        await pause(page, 3500);
      } else {
        problems.push('coverage: no gap cell found to click');
      }
      const all = page.getByRole('button', { name: /all rows|show all/i }).first();
      if (await all.count()) {
        await all.click();
        await pause(page, 2500);
      }
      await scrollSlowly(page, 900);
      await pause(page, 1500);
    }

    if (p.name === 'conditions') {
      // The 3D explorer: wait for the scene, play a few days, open a day's details.
      const scene = page.locator('.ex-canvas canvas');
      const play = page.getByRole('button', { name: 'Play', exact: true });
      if (await play.count()) {
        await scene.waitFor({ state: 'visible', timeout: 30_000 }).catch(() => problems.push('conditions: the 3D scene did not appear'));
        await page.locator('.explorer').scrollIntoViewIfNeeded();
        await pause(page, 2500);
        await play.click();
        await pause(page, 14000);
        const stop = page.getByRole('button', { name: 'Pause', exact: true });
        if (await stop.count()) await stop.click();
        await page.getByRole('button', { name: 'Day details', exact: true }).click();
        if (!(await page.locator('.ex-panel').count())) problems.push('conditions: the day panel did not open');
        await pause(page, 4000);
      } else {
        problems.push('conditions: the 3D explorer did not load');
      }
      await scrollSlowly(page, 2400);
      await pause(page, 2000);
      const img = page.locator('img').first();
      if (await img.count()) {
        await img.scrollIntoViewIfNeeded();
        const loaded = await img.evaluate((el) => el.complete && el.naturalWidth > 0);
        if (!loaded) problems.push('conditions: 3D render image did not load');
        await pause(page, 4000);
      }
    }
  }

  const video = page.video();
  await context.close();
  await browser.close();

  if (problems.length) {
    console.error('PROBLEMS:\n' + problems.map((p) => '  ' + p).join('\n'));
    process.exit(1);
  }
  if (CHECK) { console.log('All pages OK.'); return; }

  const webm = `${OUT}/demo.webm`;
  renameSync(await video.path(), webm);
  console.log(`Saved ${webm}`);
  try {
    execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-i', webm, '-c:v', 'libx264',
      '-preset', 'veryfast', '-pix_fmt', 'yuv420p', `${OUT}/demo.mp4`]);
    if (existsSync(`${OUT}/demo.mp4`)) console.log(`Saved ${OUT}/demo.mp4`);
  } catch {
    console.log('ffmpeg not found; the .webm plays in Chrome. Install ffmpeg for an .mp4.');
  }
}

main().catch((e) => { console.error(e); process.exit(1); });
