// Screenshots of every page at laptop widths, for looking at the design.
//
//   node scripts/demo/screenshots.mjs
//
// Needs the dev server on http://127.0.0.1:3000 (npm run web) and Playwright,
// like record-demo.mjs. Read-only: it loads pages and clicks a grid cell and a
// timeline leg; it never submits the new-trip form. Writes demo/shots/*.png.

import { chromium } from 'playwright';
import { mkdirSync } from 'node:fs';

const BASE = process.env.DEMO_URL ?? 'http://127.0.0.1:3000';
const TRIPS = (process.env.DEMO_TRIPS ?? 'trip-learn-french-and-ski,trip-mount-baker').split(',');
const OUT = 'demo/shots';
const WIDTHS = [1440, 1280];

async function main() {
  mkdirSync(OUT, { recursive: true });
  const browser = await chromium.launch();
  const problems = [];
  for (const width of WIDTHS) {
    const context = await browser.newContext({ viewport: { width, height: 900 } });
    const page = await context.newPage();
    page.on('console', (m) => { if (m.type() === 'error') problems.push(`${width} console: ${m.text()}`); });
    page.on('pageerror', (e) => problems.push(`${width} page error: ${e.message}`));
    const shot = async (name, fullPage = true) => {
      await page.screenshot({ path: `${OUT}/${name}-${width}.png`, fullPage });
      // A page wider than the window is the thing a laptop check is for.
      const over = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      console.log(`${name}-${width}: ${over > 0 ? `OVERFLOWS by ${over}px` : 'fits'}`);
      if (over > 0) problems.push(`${name} at ${width}: page is ${over}px wider than the window`);
    };
    const go = async (path) => {
      const res = await page.goto(BASE + path, { waitUntil: 'networkidle' });
      if ((res?.status() ?? 0) >= 400) problems.push(`${path}: HTTP ${res?.status()}`);
    };

    await go('/');
    await shot('home');
    for (const trip of TRIPS) {
      const t = trip.replace(/^trip-/, '');
      await go(`/trips/${trip}`);
      await shot(`${t}-trip`);
      await shot(`${t}-trip-top`, false);
      await go(`/trips/${trip}/coverage`);
      const gap = page.locator('button[aria-label$=": gap"]').first();
      if (await gap.count()) await gap.click();
      await shot(`${t}-coverage`);
      const all = page.getByRole('button', { name: /show all/i }).first();
      if (await all.count()) { await all.click(); await shot(`${t}-coverage-all`); }
      const leg = page.locator('.timeline a.tl-leg').nth(1);
      if (await leg.count()) {
        await leg.click();
        await page.waitForLoadState('networkidle');
        await shot(`${t}-coverage-leg`);
      }
      await go(`/trips/${trip}/conditions`);
      await shot(`${t}-conditions`);
    }
    await context.close();
  }
  await browser.close();
  if (problems.length) {
    console.error('PROBLEMS:\n' + [...new Set(problems)].map((p) => '  ' + p).join('\n'));
    process.exit(1);
  }
  console.log(`Saved to ${OUT}/`);
}

main().catch((e) => { console.error(e); process.exit(1); });
