/**
 * Real terrain, and the rule that a missing tile is no terrain, never a fake one.
 *
 * Synthetic tiles are written with pngjs so this runs without the network; the
 * last block checks the real tiles when they are on disk.
 */

import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { PNG } from 'pngjs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildGrid, contour, globalPixel, terrarium, tilePath, tilesFor, TERRAIN_DIR } from '../src/data/terrain/tiles.js';
import { headline, skiDayCoverage, terrainFor } from '../src/data/snow/scene.js';
import { summarizeCoverage, type Coverage } from '../src/data/coverage.js';
import { TERRAIN_ATTRIBUTION } from '../src/data/terrain/card.js';

/** A tile whose height rises 1 m per pixel eastwards from `base`, in Terrarium encoding. */
function writeTile(dir: string, z: number, x: number, y: number, base: number): void {
  const png = new PNG({ width: 256, height: 256 });
  for (let py = 0; py < 256; py++) {
    for (let px = 0; px < 256; px++) {
      const v = base + (x * 256 + px) - 2122 * 256 + 32768;
      const i = (py * 256 + px) * 4;
      png.data[i] = Math.floor(v / 256);
      png.data[i + 1] = Math.floor(v) % 256;
      png.data[i + 2] = Math.round((v % 1) * 256);
      png.data[i + 3] = 255;
    }
  }
  const p = tilePath(z, x, y, dir);
  mkdirSync(dirname(p), { recursive: true });
  writeFileSync(p, PNG.sync.write(png));
}

const VT = { lat: 45.2979109, lon: 6.5822693 };

describe('tile maths', () => {
  it('decodes Terrarium as R*256 + G + B/256 - 32768', () => {
    expect(terrarium(128, 0, 0)).toBe(0);
    expect(terrarium(136, 248, 128)).toBe(2296.5);
  });

  it('puts Val Thorens in tile 12/2122/1468 and covers 10 km with six tiles', () => {
    const { px, py } = globalPixel(VT.lat, VT.lon, 12);
    expect([Math.floor(px / 256), Math.floor(py / 256)]).toEqual([2122, 1468]);
    expect(tilesFor(VT.lat, VT.lon, 5000, 12).map((t) => `${t.x}/${t.y}`).sort())
      .toEqual(['2122/1467', '2122/1468', '2122/1469', '2123/1467', '2123/1468', '2123/1469']);
  });
});

describe('grid and contours from synthetic tiles', () => {
  let dir: string;
  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), 'terrain-'));
    for (const t of tilesFor(VT.lat, VT.lon, 5000, 12)) writeTile(dir, t.z, t.x, t.y, 1000);
  });
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  it('samples a 161 x 161 grid that rises eastwards, as the tiles do', () => {
    const r = buildGrid(VT.lat, VT.lon, 5000, 161, dir);
    if ('missing' in r) throw new Error(r.missing.join());
    const g = r.grid;
    expect(g.heights).toHaveLength(161 * 161);
    const row = g.heights.slice(80 * 161, 81 * 161);
    expect(row[160]).toBeGreaterThan(row[0]);
    expect(g.heights[0]).toBeCloseTo(g.heights[160 * 161], 0); // north-south flat
  });

  it('draws a contour where the level is inside the area, and none where it is not', () => {
    const r = buildGrid(VT.lat, VT.lon, 5000, 161, dir);
    if ('missing' in r) throw new Error(r.missing.join());
    const mid = Math.round((r.grid.min_m + r.grid.max_m) / 2);
    expect(contour(r.grid, mid).length).toBeGreaterThan(100);
    expect(contour(r.grid, r.grid.min_m - 50)).toEqual([]);
    expect(contour(r.grid, r.grid.max_m + 50)).toEqual([]);
  });

  it('reports missing tiles instead of building a surface', () => {
    const empty = mkdtempSync(join(tmpdir(), 'terrain-empty-'));
    try {
      const r = buildGrid(VT.lat, VT.lon, 5000, 161, empty);
      expect('missing' in r && r.missing).toHaveLength(6);
    } finally {
      rmSync(empty, { recursive: true, force: true });
    }
  });
});

type Exp = Parameters<typeof terrainFor>[0];

function exposure(over: Partial<Exp> = {}): Exp {
  return {
    trip_id: 't', leg_id: 'L2', village_m: 2300,
    resort: { resort_id: 74, resort_name: 'Val Thorens', lowest_point_m: 1110, highest_point_m: 3230, grid_cell_id: '45.375,6.625', location_suspect: false, latitude: VT.lat, longitude: VT.lon },
    snow_line: [{ month: 11, snow_line_m: 1169, bound: 'estimate', method: 'cover_estimate', estimated: true, confidence: 0.3, basis: '', village_vs_line: 'above', days: ['d07'] }],
    no_finding_because: [],
    days: [
      { day_id: 'd07', date: '2026-11-28', month: 11, ski_day: false, on_snow: 'likely', coverage: 'gap', gap_slots: ['warm_socks'] },
      { day_id: 'd20', date: '2026-12-11', month: 12, ski_day: false, on_snow: 'no', coverage: 'gap', gap_slots: ['power_adapter'] },
    ],
    affected_days: ['d07'], conflicts_with: [], findings_on_file: [],
    open_questions: [{ key: 'TRIP#t#QUESTION#snow-underfoot-L2', asked: '', status: 'open' }],
    sources: [], note: '',
    ...over,
  } as Exp;
}

describe('terrain for a leg', () => {
  it('is unavailable, with a reason, when there is no resort, a suspect location, or no tiles', () => {
    expect(terrainFor(exposure({ resort: null }))).toEqual({ status: 'unavailable', reason: 'no resort matched this leg' });
    const suspect = terrainFor(exposure({ resort: { ...exposure().resort!, location_suspect: true } }));
    expect(suspect.status === 'unavailable' && suspect.reason).toMatch(/location_suspect/);
    const empty = mkdtempSync(join(tmpdir(), 'terrain-none-'));
    try {
      const none = terrainFor(exposure(), empty);
      expect(none.status).toBe('unavailable');
      expect(none.status === 'unavailable' && none.reason).toMatch(/npm run terrain:fetch/);
    } finally {
      rmSync(empty, { recursive: true, force: true });
    }
  });

  it('names a level outside the area instead of drawing it', () => {
    const dir = mkdtempSync(join(tmpdir(), 'terrain-'));
    try {
      for (const t of tilesFor(VT.lat, VT.lon, 5000, 12)) writeTile(dir, t.z, t.x, t.y, 1500);
      const t = terrainFor(exposure(), dir);
      if (t.status !== 'ok') throw new Error(t.reason);
      expect(t.snow[0].segments).toEqual([]);
      expect(t.snow[0].note).toMatch(/1169 m is below this whole 10 km area/);
      expect(t.white_above_m).toBe(1169);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('headline', () => {
  // Two ski days and one that is not. The cells are what the coverage grid
  // would hold; only those on ski days may reach the headline or a strip.
  const cell = (slot: string, day_id: string, status: string, shortfall: number | null = null) =>
    ({ slot, day_id, leg_id: 'L2', status, shortfall, required: shortfall === null ? null : 3, recommendation: null, sourcing_window: null });
  const cov = {
    trip_id: 't', days: [], missing: [], anomalies: [],
    legs: [{ leg_id: 'L2', label: 'UCPA Val Thorens', first_date: '2026-11-28', last_date: '2026-11-30', days: 3 }],
    slots: ['baselayer_top', 'warm_socks', 'snow_eye_protection', 'swimwear', 'power_adapter', 'skis']
      .map((slot) => ({ slot, label: slot, display: slot === 'snow_eye_protection' ? 'ski goggles' : slot.replace(/_/g, ' '), category: '' })),
    cells: [
      cell('power_adapter', 'd07', 'gap'), cell('warm_socks', 'd07', 'gap'),
      cell('warm_socks', 'd08', 'gap'), cell('warm_socks', 'd09', 'gap'),
      cell('snow_eye_protection', 'd08', 'gap'), cell('snow_eye_protection', 'd09', 'gap'),
      cell('swimwear', 'd09', 'gap'),
      cell('baselayer_top', 'd08', 'matched', 1), cell('baselayer_top', 'd09', 'matched', 1),
      cell('skis', 'd08', 'provided_on_site'), cell('skis', 'd09', 'provided_on_site'),
    ],
  } as unknown as Coverage;
  const leg = exposure({
    days: [
      { day_id: 'd07', date: '2026-11-28', month: 11, ski_day: false, on_snow: 'likely', coverage: 'gap', gap_slots: ['power_adapter', 'warm_socks'] },
      { day_id: 'd08', date: '2026-11-29', month: 11, ski_day: true, on_snow: 'yes', coverage: 'gap', gap_slots: ['warm_socks', 'snow_eye_protection'] },
      { day_id: 'd09', date: '2026-11-30', month: 11, ski_day: true, on_snow: 'yes', coverage: 'gap', gap_slots: ['warm_socks', 'snow_eye_protection', 'swimwear'] },
    ],
  });

  it('is the coverage summary over the ski days\' cells, and nothing from any other day', () => {
    const h = headline(cov, [leg]);
    expect(h.ski_days).toBe(2);
    expect(h.items).toEqual(summarizeCoverage({ ...cov, cells: cov.cells.filter((c) => c.day_id !== 'd07') }));
    expect(h.text).toBe('Missing on all 2 ski days: ski goggles, warm socks. Missing on 1 of the 2 ski days: swimwear.');
    expect(h.text).not.toMatch(/power adapter/);
    expect(h.sub).toEqual(['Owned but too few for the trip: baselayer top.', 'Open question: grip on village ice.']);
  });

  it('says so when nothing is missing, and when coverage cannot be computed', () => {
    const none = headline({ ...cov, cells: cov.cells.filter((c) => c.status === 'provided_on_site') }, [exposure({ ...leg, open_questions: [] })]);
    expect(none).toMatchObject({ text: 'Nothing is missing on the 2 ski days.', sub: [], items: [] });
    const unknown = headline({ ...cov, missing: ['MATCH (L4 has not run): needs cannot be marked matched or gap'] }, [leg]);
    expect(unknown.text).toMatch(/^Cannot say what the ski days are missing: MATCH \(L4 has not run\)/);
    expect(unknown.items).toEqual([]);
  });

  it('gives each leg one tile per need on its ski days: gap, covered or provided on site', () => {
    const strip = skiDayCoverage(cov, [leg]).L2;
    expect(strip).toMatchObject({ label: 'UCPA Val Thorens', ski_days: 2, counts: { gap: 3, covered: 1, provided_on_site: 1 } });
    expect(strip.needs.map((n) => `${n.slot}:${n.status}`)).toEqual([
      'warm_socks:gap', 'snow_eye_protection:gap', 'swimwear:gap', 'baselayer_top:covered', 'skis:provided_on_site',
    ]);
  });

  it('carries the attribution the terrain source requires for Europe', () => {
    expect(TERRAIN_ATTRIBUTION.join(' ')).toMatch(/Copernicus.*EU-DEM/);
  });
});

describe.skipIf(!existsSync(tilePath(12, 2122, 1468, TERRAIN_DIR)))('the real tiles on disk', () => {
  it('put Val Thorens at the village elevation the itinerary states', () => {
    const r = buildGrid(VT.lat, VT.lon);
    if ('missing' in r) throw new Error(r.missing.join());
    expect(Math.abs(r.grid.center_m - 2300)).toBeLessThan(50);
    expect(r.grid.max_m).toBeGreaterThan(3000);
  });
});
