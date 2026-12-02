// Drives the 3D explorer on the conditions page in a real browser: moves the
// slider, plays, clicks a day marker in the scene, resets the view, and saves
// screenshots to demo/explorer/. Loads pages and clicks; submits nothing.
//
//   node scripts/demo/explorer-check.mjs
//
// Needs the dev server on http://127.0.0.1:3000 (npm run web) and Playwright.
// Exits non-zero on any console error or failed expectation.

import { chromium } from 'playwright';
import { mkdirSync } from 'node:fs';

const BASE = process.env.DEMO_URL ?? 'http://127.0.0.1:3000';
const TRIP = process.env.DEMO_TRIP ?? 'trip-learn-french-and-ski';
const OUT = 'demo/explorer';

const problems = [];
const expect = (ok, what) => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}`); if (!ok) problems.push(what); };

async function main() {
  mkdirSync(OUT, { recursive: true });
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  page.on('console', (m) => { if (m.type() === 'error') problems.push(`console: ${m.text()}`); });
  page.on('pageerror', (e) => problems.push(`page error: ${e.message}`));

  const t0 = Date.now();
  await page.goto(`${BASE}/trips/${TRIP}/conditions`, { waitUntil: 'domcontentloaded' });
  const canvas = page.locator('.ex-canvas canvas');
  await canvas.waitFor({ state: 'visible', timeout: 30_000 });
  console.log(`scene canvas visible ${Date.now() - t0} ms after navigation`);
  await page.locator('.explorer').scrollIntoViewIfNeeded();
  await page.waitForTimeout(1500);
  const shot = (name) => page.screenshot({ path: `${OUT}/${name}.png` });
  const now = () => page.locator('.ex-now').innerText();
  const caption = async () => ((await page.locator('.ex-caption').count()) ? page.locator('.ex-caption').innerText() : null);
  const slider = page.locator('.ex-slider input[type=range]');
  const stops = Number(await slider.getAttribute('max')) + 1;
  console.log(`slider has ${stops} stops; opens on: ${await now()}`);
  console.log(`caption: ${(await caption())?.replaceAll('\n', ' | ')}`);
  await shot('01-first-ski-day');

  // Find a marker the way a person does: move the pointer over the scene until
  // it turns into a hand. The camera looks at the resort, and the markers
  // stand on a line through it, so sweep outwards from the centre of the canvas.
  let box = await canvas.boundingBox();
  let centre = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  const findMarker = async (direction, skipDate) => {
    for (let dx = 4; dx < box.width / 2 - 20; dx += 7) {
      for (let dy = -90; dy <= 90; dy += 9) {
        const at = { x: centre.x + direction * dx, y: centre.y + dy };
        await page.mouse.move(at.x, at.y);
        await page.waitForTimeout(12);
        if (!(await page.evaluate(() => document.body.style.cursor === 'pointer'))) continue;
        await page.waitForTimeout(60);
        const date = (await page.locator('.ex-tag-day').allInnerTexts()).at(-1);
        if (date !== skipDate) return { ...at, date };
      }
    }
    return null;
  };
  const before = await now();
  const selectedDate = (await page.locator('.ex-tag-day').allInnerTexts())[0];
  const first = await findMarker(1, selectedDate);
  expect(first !== null, `a marker other than the selected day's (${selectedDate}) is under the pointer: ${first?.date}`);
  if (first) {
    await page.mouse.click(first.x, first.y);
    await page.waitForTimeout(600);
    expect(await page.locator('.ex-panel').count() === 1, 'clicking the marker opens the day panel');
    const after = await now();
    expect(after !== before && after.includes(first.date), `and moves the slider to its day (${before.split(' · ')[0]} -> ${after.split(' · ').slice(0, 2).join(', ')})`);
    console.log(`panel: ${(await page.locator('.ex-panel').innerText()).split('\n').filter(Boolean).slice(0, 12).join(' / ')}`);
    await page.mouse.move(centre.x, box.y + box.height - 30);
    await page.waitForTimeout(300);
    await shot('02-marker-clicked-panel');
  }
  // The panel narrowed the canvas: measure again before pointing at it.
  box = await canvas.boundingBox();
  centre = { x: box.x + box.width / 2, y: box.y + box.height / 2 };

  // Orbit by dragging, then reset.
  await page.mouse.move(centre.x - 200, centre.y + 120);
  await page.mouse.down();
  await page.mouse.move(centre.x + 60, centre.y + 40, { steps: 12 });
  await page.mouse.up();
  await page.waitForTimeout(400);
  await shot('03-orbited');
  await page.getByRole('button', { name: 'Reset view' }).click();
  await page.waitForTimeout(1800);
  await shot('04-reset');

  // The slider, stop by stop: every day says where it is; only drawn legs show a caption.
  await page.getByRole('button', { name: 'Close day details' }).click();
  const seen = new Map();
  for (let i = 0; i < stops; i++) {
    await slider.fill(String(i));
    await page.waitForTimeout(60);
    const cover = (await page.locator('.ex-cover h3').count()) ? await page.locator('.ex-cover h3').innerText() : null;
    const cap = await caption();
    const key = cover ? `cover: ${cover}` : `scene: ${cap?.split('\n').slice(0, 3).join(' | ')}`;
    seen.set(key, [...(seen.get(key) ?? []), i + 1]);
  }
  for (const [k, days] of seen) console.log(`days ${days[0]}-${days.at(-1)} (${days.length}): ${k}`);
  expect([...seen.keys()].some((k) => k.includes('not matched, nothing drawn')), 'an unmatched ski leg shows the "not matched, nothing drawn" card');
  expect([...seen.keys()].some((k) => k.startsWith('scene:')), 'at least one leg draws a scene');
  await shot('05-last-day');

  // Fly between two drawn legs, and play.
  const byLeg = new Map();
  for (const [k, d] of seen) if (k.startsWith('scene:') && !byLeg.has(k.split(' | ')[0])) byLeg.set(k.split(' | ')[0], d[0]);
  const firstScene = [...byLeg.values()];
  if (firstScene.length > 1) {
    await slider.fill(String(firstScene[0] - 1));
    await page.waitForTimeout(1500);
    await slider.fill(String(firstScene[1] - 1));
    await page.waitForTimeout(350);
    await shot('06-mid-flight');
    await page.waitForTimeout(2200);
    await shot('07-second-resort');
  }
  const from = await now();
  await page.getByRole('button', { name: 'Play' }).click();
  await page.waitForTimeout(3800);
  expect(await page.getByRole('button', { name: 'Pause' }).count() === 1, 'play turns into pause while playing');
  await page.getByRole('button', { name: 'Pause' }).click();
  const to = await now();
  expect(from !== to, `play advanced the day (${from.split(' · ')[0]} -> ${to.split(' · ')[0]})`);
  await page.locator('.ex-legend').scrollIntoViewIfNeeded();
  await shot('08-legend');

  // A refresh lands on the same day.
  const url = page.url();
  expect(/[?&]day=/.test(url), `the day is in the URL (${url.split('?')[1]})`);
  await page.reload({ waitUntil: 'domcontentloaded' });
  await canvas.waitFor({ state: 'visible', timeout: 30_000 });
  await page.waitForTimeout(800);
  expect((await now()) === to, 'a refresh lands on the same day');

  await browser.close();
  if (problems.length) { console.error('PROBLEMS:\n' + problems.map((p) => '  ' + p).join('\n')); process.exit(1); }
  console.log(`Explorer OK. Screenshots in ${OUT}/`);
}

main().catch((e) => { console.error(e); process.exit(1); });
