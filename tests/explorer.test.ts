/**
 * The 3D explorer's data: the day-to-resort mapping, what each ski leg draws,
 * the route that serves it, and the geometry the browser builds from it.
 *
 * No browser and no network. The warehouse is the synthetic one; terrain
 * tiles are written with pngjs. The rule under test throughout: a leg draws
 * real terrain, or a labelled schematic with the reason, or nothing -- never
 * a surface that was not read from a tile.
 */

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { PNG } from 'pngjs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { TripStore } from '../src/store/store.js';
import { dayKey, legKey, metaKey } from '../src/store/keys.js';
import { openWarehouse } from '../src/data/warehouse.js';
import { loadAll } from '../src/data/load/index.js';
import { transform } from '../src/data/transform/run.js';
import type { Coverage, CoverageCell } from '../src/data/coverage.js';
import type { McpContext } from '../src/mcp/context.js';
import { EXPLORER_GRID_N, buildExplorer, explorerStops, legScene, type Explorer, type LegScene } from '../src/data/explorer.js';
import { tilePath, tilesFor } from '../src/data/terrain/tiles.js';
import {
  SLOT_KM, chainSegments, heightAt, markerEastM, markerPosition, placeLegs, tileMonth, viewTarget,
} from '../app/trips/[tripId]/conditions/explorer-geometry.js';
import { writeSyntheticRaw } from './helpers/synthetic-kaggle.js';

const TRIP = 'trip-explorer-test';
const TELLURIDE = { lat: 37.9374939, lon: -107.812285 };

let dir: string;
let ctx: McpContext;
let tiles: string;

/** A Terrarium tile whose ground rises 1 m per pixel eastwards from 2700 m. */
function writeTile(root: string, z: number, x: number, y: number, x0: number): void {
  const png = new PNG({ width: 256, height: 256 });
  for (let py = 0; py < 256; py++) {
    for (let px = 0; px < 256; px++) {
      const v = 2700 + (x - x0) * 256 + px + 32768;
      const i = (py * 256 + px) * 4;
      png.data[i] = Math.floor(v / 256);
      png.data[i + 1] = v % 256;
      png.data[i + 2] = 0;
      png.data[i + 3] = 255;
    }
  }
  const p = tilePath(z, x, y, root);
  mkdirSync(dirname(p), { recursive: true });
  writeFileSync(p, PNG.sync.write(png));
}

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), 'explorer-'));
  writeSyntheticRaw(join(dir, 'raw'));
  const wh = await openWarehouse(join(dir, 'wh.duckdb'));
  await loadAll(wh.conn, join(dir, 'raw'));
  await transform(wh.conn);
  wh.close();
  ctx = { stateDir: join(dir, 'state'), warehouseFile: join(dir, 'wh.duckdb'), sqlDir: 'sql' };

  tiles = join(dir, 'terrain');
  const need = tilesFor(TELLURIDE.lat, TELLURIDE.lon, 5000, 12);
  const x0 = Math.min(...need.map((t) => t.x));
  for (const t of need) writeTile(tiles, t.z, t.x, t.y, x0);

  // Three legs: a city, a ski leg the warehouse can match, and one it cannot.
  const store = new TripStore(TRIP, ctx.stateDir);
  store.put(metaKey(TRIP), { trip_id: TRIP, name: 'Explorer test', start_date: '2027-01-01', duration_days: 6 }, 'test');
  const leg = (leg_id: string, location: string, start_date: string, duration_days: number, provided: string[]) =>
    store.put(legKey(TRIP, leg_id), {
      leg_id, trip_id: TRIP, location, start_date, duration_days, role: 'x', accommodation: 'condo',
      climate_band: 'alpine_winter_high', laundry_access: 'possible', carry_mode: 'base',
      equipment_provided_on_site: provided, daily_load: 'none',
    }, 'L1');
  const day = (leg_id: string, day_id: string, date: string, activity_type: string[]) =>
    store.put(dayKey(TRIP, leg_id, day_id), { day_id, leg_id, date, activity_type, elevation_band: 'alpine', exposure: 'exposed' }, 'L1');
  leg('L1-denver', 'Denver, Colorado', '2027-01-01', 1, []);
  day('L1-denver', 'd01', '2027-01-01', ['city']);
  leg('L2-telluride', 'Telluride, Colorado (2660m)', '2027-01-02', 3, ['skis']);
  day('L2-telluride', 'd02', '2027-01-02', ['travel']);
  day('L2-telluride', 'd03', '2027-01-03', ['ski_resort_day']);
  day('L2-telluride', 'd04', '2027-01-04', ['ski_resort_day']);
  leg('L3-chamonix', 'UCPA Chamonix (1035m)', '2027-01-05', 2, []);
  day('L3-chamonix', 'd05', '2027-01-05', ['ski_resort_day']);
  day('L3-chamonix', 'd06', '2027-01-06', ['travel']);
  store.flush();
});

afterAll(() => rmSync(dir, { recursive: true, force: true }));

const sceneOf = (e: Explorer, legId: string): LegScene | null => e.legs.find((l) => l.leg_id === legId)!.scene;

describe('day-to-resort mapping', () => {
  it('gives one stop per trip day in date order, each on its own leg', async () => {
    const e = await buildExplorer(ctx, TRIP, tiles);
    expect(e.stops.map((s) => [s.index, s.day_id, s.leg_id, s.month])).toEqual([
      [0, 'd01', 'L1-denver', 1], [1, 'd02', 'L2-telluride', 1], [2, 'd03', 'L2-telluride', 1],
      [3, 'd04', 'L2-telluride', 1], [4, 'd05', 'L3-chamonix', 1], [5, 'd06', 'L3-chamonix', 1],
    ]);
  });

  it('marks ski legs and ski days apart: a travel day on a ski leg is on the leg, not a ski day', async () => {
    const e = await buildExplorer(ctx, TRIP, tiles);
    expect(e.stops.map((s) => [s.ski_leg, s.ski_day])).toEqual([
      [false, false], [true, false], [true, true], [true, true], [true, true], [true, false],
    ]);
  });

  it('maps each leg to what it draws: nothing for a city, terrain for a match, a card for no match', async () => {
    const e = await buildExplorer(ctx, TRIP, tiles);
    expect(sceneOf(e, 'L1-denver')).toBeNull();
    expect(sceneOf(e, 'L2-telluride')).toMatchObject({ kind: 'terrain', resort: { resort_id: 218, resort_name: 'Telluride' } });
    expect(sceneOf(e, 'L3-chamonix')).toMatchObject({ kind: 'unmatched' });
    expect((sceneOf(e, 'L3-chamonix') as { reason: string }).reason).toMatch(/no resort matched/);
    // Only the leg that draws something takes a place in the scene.
    expect(placeLegs(e).map((p) => [p.leg_id, p.x, p.stops.map((s) => s.day_id)])).toEqual([['L2-telluride', 0, ['d02', 'd03', 'd04']]]);
  });

  it('reads a day\'s needs off the coverage cells, worst first, with the stage that wrote each', () => {
    const cell = (over: Partial<CoverageCell>): CoverageCell => ({
      slot: 'warm_socks', day_id: 'd02', date: '2027-01-02', leg_id: 'L2', status: 'matched', necessity: 'required', confidence: 0.9,
      low_confidence: false, rationale: 'r', items: [{ item_id: 'socks', rationale: 'wool' }], shortfall: 0, required: null,
      recommendation: null, sourcing_window: null,
      need_written_by: { key: 'PROFILE', stage: 'L3', at: 't' }, status_written_by: { key: 'MATCH', stage: 'L4', at: 't' }, ...over,
    });
    const cov: Coverage = {
      trip_id: 't',
      days: [{ day_id: 'd01', date: '2027-01-01', leg_id: 'L1' }, { day_id: 'd02', date: '2027-01-02', leg_id: 'L2' }, { day_id: 'd03', date: '2027-01-03', leg_id: 'L2' }],
      legs: [{ leg_id: 'L1', label: 'Denver', first_date: '2027-01-01', last_date: '2027-01-01', days: 1 }, { leg_id: 'L2', label: 'Telluride', first_date: '2027-01-02', last_date: '2027-01-03', days: 2 }],
      slots: [
        { slot: 'warm_socks', label: 'warm socks', display: 'warm socks', category: 'c' },
        { slot: 'snow_eye_protection', label: 'snow eye protection', display: 'ski goggles', category: 'c' },
        { slot: 'skis', label: 'skis', display: 'skis', category: 'c' },
      ],
      cells: [
        cell({}),
        cell({ slot: 'skis', status: 'provided_on_site', items: [], shortfall: null, need_written_by: { key: 'LEG', stage: 'L1', at: 't' }, status_written_by: null }),
        cell({ slot: 'snow_eye_protection', status: 'gap', items: [], shortfall: 1, required: 1, recommendation: 'buy_en_route' }),
        cell({ day_id: 'd03', date: '2027-01-03', shortfall: 2, required: 5, recommendation: 'buy_en_route' }),
      ],
      missing: [], anomalies: [],
    };
    const stops = explorerStops(cov, new Set(['L2']), new Set(['d03']));
    expect(stops.map((s) => [s.day_id, s.leg_label, s.ski_leg, s.ski_day, s.status])).toEqual([
      ['d01', 'Denver', false, false, 'none'],
      ['d02', 'Telluride', true, false, 'gap'],
      ['d03', 'Telluride', true, true, 'short'],
    ]);
    expect(stops[1].needs.map((n) => [n.display, n.status, n.need_stage, n.status_stage])).toEqual([
      ['ski goggles', 'gap', 'L3', 'L4'],
      ['warm socks', 'matched', 'L3', 'L4'],
      ['skis', 'provided_on_site', 'L1', null],
    ]);
    expect(stops[1].needs[0]).toMatchObject({ recommendation: 'buy_en_route', shortfall: 1 });
    expect(stops[2].needs[0]).toMatchObject({ status: 'short', shortfall: 2, required: 5, items: [{ item_id: 'socks' }] });
  });
});

describe('what a ski leg draws', () => {
  it('serves real heights on the coarser browser grid, with the month\'s snow line', async () => {
    const s = sceneOf(await buildExplorer(ctx, TRIP, tiles), 'L2-telluride');
    if (s?.kind !== 'terrain') throw new Error(`expected terrain, got ${s?.kind}`);
    expect(s.grid.n).toBe(EXPLORER_GRID_N);
    expect(s.grid.heights).toHaveLength(EXPLORER_GRID_N * EXPLORER_GRID_N);
    expect(s.grid.cell_m).toBe(100);
    // The synthetic ground rises eastwards and is the same on every row.
    expect(s.grid.heights[EXPLORER_GRID_N - 1]).toBeGreaterThan(s.grid.heights[0]);
    expect(s.grid.heights[EXPLORER_GRID_N * 50]).toBeCloseTo(s.grid.heights[0], 0);
    expect(s.snow.map((m) => m.month)).toEqual([1]);
    expect(s.snow[0]).toMatchObject({ level_m: 2659, estimated: false });
    expect(s.snow[0].basis).toMatch(/base depth/);
  });

  it('falls back to a labelled schematic band, with the reason, when the tiles are not on disk', async () => {
    const s = sceneOf(await buildExplorer(ctx, TRIP, join(dir, 'no-tiles-here')), 'L2-telluride');
    expect(s).toMatchObject({ kind: 'schematic', lowest_m: 2659, highest_m: 3815, village_m: 2660 });
    expect((s as { reason: string }).reason).toMatch(/terrain tiles not on disk .*npm run terrain:fetch/);
    expect(s).not.toHaveProperty('grid');
  });

  it('draws nothing, and says why, when the warehouse is not built', async () => {
    const e = await buildExplorer({ ...ctx, warehouseFile: join(dir, 'absent.duckdb') }, TRIP, tiles);
    for (const id of ['L2-telluride', 'L3-chamonix']) {
      expect(sceneOf(e, id)).toMatchObject({ kind: 'unavailable' });
      expect((sceneOf(e, id) as { reason: string }).reason).toMatch(/warehouse is not built.*npm run data:load/);
    }
    // The days do not depend on the warehouse.
    expect(e.stops).toHaveLength(6);
    expect(placeLegs(e)).toEqual([]);
  });

  it('draws nothing for a matched resort with neither terrain nor an elevation band', () => {
    const exp = {
      resort: { resort_id: 9, resort_name: 'Bandless', lowest_point_m: null, highest_point_m: 2000, grid_cell_id: 'g', location_suspect: false },
      village_m: null, snow_line: [], no_finding_because: ['dim_resort 9 has no elevation band'],
    } as unknown as Parameters<typeof legScene>[0];
    const s = legScene(exp, { status: 'unavailable', reason: 'dim_resort has no coordinates for this resort' });
    expect(s.kind).toBe('unavailable');
    expect((s as { reason: string }).reason).toMatch(/Bandless is matched, but dim_resort has no coordinates.*no elevation band/);
  });
});

describe('the data route', () => {
  type Get = (req: Request, c: { params: Promise<{ tripId: string }> }) => Promise<Response>;
  let GET: Get;
  beforeAll(async () => {
    // STATE_DIR is read when src/web/jobs.ts loads, so it is set before the route is imported.
    process.env.STATE_DIR = ctx.stateDir;
    delete process.env.PUBLISHED_DIR;
    ({ GET } = await import('../app/api/trips/[tripId]/explorer/route.js') as { GET: Get });
  });
  const call = (tripId: string) => GET(new Request(`http://test/api/trips/${tripId}/explorer`), { params: Promise.resolve({ tripId }) });

  it('is 404 for a trip that is not on disk and for an id that is not a trip id', async () => {
    expect((await call('trip-not-here')).status).toBe(404);
    expect((await call('../state/trip-explorer-test')).status).toBe(404);
  });

  it('serves the trip read from disk: every day a stop, a scene for each ski leg and none for the rest', async () => {
    const res = await call(TRIP);
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toMatch(/application\/json/);
    const e = await res.json() as Explorer;
    expect(e.trip_id).toBe(TRIP);
    expect(e.stops.map((s) => s.day_id)).toEqual(['d01', 'd02', 'd03', 'd04', 'd05', 'd06']);
    expect(e.vertical_exaggeration).toBe(1.5);
    // The route reads the real warehouse and tiles, which this machine may or
    // may not have. Whatever is there, a ski leg gets a scene of a known kind
    // and a city leg gets none.
    expect(sceneOf(e, 'L1-denver')).toBeNull();
    for (const id of ['L2-telluride', 'L3-chamonix']) {
      expect(['terrain', 'schematic', 'unmatched', 'unavailable']).toContain(sceneOf(e, id)?.kind);
    }
    // PROFILE and MATCH are not on this trip, and the route says so rather than showing empty days as covered.
    expect(e.missing.join(' ')).toMatch(/PROFILE.*MATCH/);
  });
});

describe('geometry the browser builds', () => {
  it('joins contour segments end to end, using each exactly once', () => {
    // An open line of three segments given out of order, and a separate closed square.
    const lines = chainSegments([
      [10, 0, 20, 0], [0, 0, 10, 0], [30, 5, 20, 0],
      [100, 100, 110, 100], [110, 100, 110, 110], [110, 110, 100, 110], [100, 110, 100, 100],
    ]);
    expect(lines).toHaveLength(2);
    expect(lines[0]).toEqual([[0, 0], [10, 0], [20, 0], [30, 5]]);
    expect(lines[1]).toHaveLength(5);
    expect(lines[1][0]).toEqual(lines[1][4]);
    expect(lines.reduce((n, l) => n + l.length - 1, 0)).toBe(7);
  });

  it('stands a leg\'s markers in date order on a line through the resort, on the ground', async () => {
    const e = await buildExplorer(ctx, TRIP, tiles);
    expect(markerEastM(1)).toEqual([0]);
    expect(markerEastM(3)).toEqual([-700, 0, 700]);
    expect(markerEastM(21)[20] - markerEastM(21)[0]).toBeCloseTo(6000);
    const [p] = placeLegs(e);
    if (p.scene.kind !== 'terrain') throw new Error('expected terrain');
    const xs = p.stops.map((s) => markerPosition(p, s, e.vertical_exaggeration));
    expect(xs.map((m) => m[0])).toEqual([-0.7, 0, 0.7]);
    // The head stands a fixed stem above the exaggerated ground under it.
    expect(xs[1][1]).toBeCloseTo((heightAt(p.scene.grid, 0, 0) * 1.5) / 1000 + 0.45, 6);
    // The ground rises eastwards, so the markers do too.
    expect(xs[2][1]).toBeGreaterThan(xs[0][1]);
    expect(viewTarget(p, 1.5)).toEqual([0, (p.scene.grid.center_m * 1.5) / 1000, 0]);
  });

  it('interpolates heights between samples and clamps at the edge', () => {
    const g = { n: 2, half_m: 50, cell_m: 100, heights: [0, 100, 200, 300], min_m: 0, max_m: 300, center_m: 150 };
    expect(heightAt(g, -50, -50)).toBe(0);
    expect(heightAt(g, 50, 50)).toBe(300);
    expect(heightAt(g, 0, 0)).toBe(150);
    expect(heightAt(g, 9999, -9999)).toBe(100);
  });

  it('sets drawn legs side by side and shades each for a month the leg is there', () => {
    const stop = (index: number, leg_id: string, month: number) => ({ index, leg_id, month, day_id: `d${index}` }) as Explorer['stops'][number];
    const band = { kind: 'schematic', resort: {}, reason: 'r', lowest_m: 1000, highest_m: 2000, village_m: null, snow: [] } as unknown as LegScene;
    const e = {
      stops: [stop(0, 'A', 11), stop(1, 'B', 11), stop(2, 'B', 12), stop(3, 'C', 12), stop(4, 'D', 1)],
      legs: [
        { leg_id: 'A', label: 'A', scene: null, no_snow_line: [] },
        { leg_id: 'B', label: 'B', scene: band, no_snow_line: [] },
        { leg_id: 'C', label: 'C', scene: { kind: 'unmatched', reason: 'r' }, no_snow_line: [] },
        { leg_id: 'D', label: 'D', scene: band, no_snow_line: [] },
      ],
    } as unknown as Explorer;
    const placed = placeLegs(e);
    expect(placed.map((p) => [p.leg_id, p.x])).toEqual([['B', 0], ['D', SLOT_KM]]);
    const [b, d] = placed;
    expect(tileMonth(b, e.stops[2])).toBe(12); // on the leg: the slider's month
    expect(tileMonth(b, e.stops[0])).toBe(11); // before it: the leg's first day
    expect(tileMonth(b, e.stops[4])).toBe(12); // after it: the leg's last day
    expect(tileMonth(d, e.stops[1])).toBe(1);
    expect(viewTarget(b, 1.5)).toEqual([0, 2.25, 0]);
    expect(markerPosition(b, e.stops[1], 1.5)).toEqual([-0.35, 1.5 + 0.45, 1]);
  });
});
