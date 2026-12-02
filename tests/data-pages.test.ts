/**
 * The conditions page's data and drawing rules, without a browser.
 *
 * A temporary Telluride trip (no real one exists until the pipeline is run on
 * fixtures/trip-telluride-ski.txt) over the synthetic warehouse, whose
 * snowfall file has a quarantined 1689 cm base and a reporting gap.
 */

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { TripStore } from '../src/store/store.js';
import { dayKey, legKey, metaKey } from '../src/store/keys.js';
import { openWarehouse, type Warehouse } from '../src/data/warehouse.js';
import { loadAll } from '../src/data/load/index.js';
import { transform } from '../src/data/transform/run.js';
import { conditionsView } from '../src/data/conditions-view.js';
import { SnowCoverChart, SnowfallChart } from '../app/trips/[tripId]/conditions/charts.js';
import { writeSyntheticRaw } from './helpers/synthetic-kaggle.js';

let dir: string;
let wh: Warehouse;
const TRIP = 'trip-telluride-test';

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), 'pages-'));
  writeSyntheticRaw(join(dir, 'raw'));
  wh = await openWarehouse(join(dir, 'wh.duckdb'));
  await loadAll(wh.conn, join(dir, 'raw'));
  await transform(wh.conn);

  const store = new TripStore(TRIP, join(dir, 'state'));
  store.put(metaKey(TRIP), { trip_id: TRIP, name: 'Telluride test', start_date: '2027-01-02', duration_days: 3 }, 'test');
  store.put(legKey(TRIP, 'L1'), {
    leg_id: 'L1', trip_id: TRIP, location: 'Telluride, Colorado (2660m)', start_date: '2027-01-02', duration_days: 3,
    role: 'ski', accommodation: 'condo', climate_band: 'alpine_winter_high', laundry_access: 'possible',
    carry_mode: 'base', equipment_provided_on_site: [], daily_load: 'none',
  }, 'test');
  for (const [i, date] of ['2027-01-02', '2027-01-03', '2027-01-04'].entries()) {
    store.put(dayKey(TRIP, 'L1', `d0${i + 1}`), {
      day_id: `d0${i + 1}`, leg_id: 'L1', date, activity_type: ['ski_resort_day'], elevation_band: 'alpine', exposure: 'exposed',
    }, 'test');
  }
  store.flush();
});

afterAll(() => {
  wh.close();
  rmSync(dir, { recursive: true, force: true });
});

describe('conditions view', () => {
  it('returns reported days only, with the quarantined base and its raw value', async () => {
    const [leg] = await conditionsView(wh.conn, TRIP, join(dir, 'state'));
    expect(leg.match).toMatchObject({ status: 'matched', resort_id: 218 });
    expect(leg.months).toEqual([1]);
    expect(leg.daily.map((d) => d.date)).toEqual(['2017-01-02', '2017-01-03']);
    expect(leg.daily[1]).toMatchObject({
      base_depth_cm: null, base_depth_status: 'quarantined_out_of_range',
      quarantined: { raw_value: '1689 cm', rule: 'base_depth_out_of_range' },
    });
  });

  it('draws the quarantined base as a marked point at what the file said, and does not join across it', async () => {
    const [leg] = await conditionsView(wh.conn, TRIP, join(dir, 'state'));
    const svg = renderToStaticMarkup(createElement(SnowfallChart, { daily: leg.daily, legMonths: leg.months }));
    expect(svg).toContain('class="quarantined"');
    expect(svg).toContain('base &quot;1689 cm&quot; in the file, not used (base_depth_out_of_range); drawn at the top of the scale');
    // One reported base and one quarantined one: no segment to draw.
    expect(svg).toMatch(/class="base-line" d=""|d="" class="base-line"/);
    expect((svg.match(/class="base-pt"/g) ?? []).length).toBe(1);
  });

  it('breaks the line across a day that is not in the file', () => {
    const p = (date: string, base: number) => ({
      date, ski_season: '2016-17', new_snow_cm: 5, base_depth_cm: base, base_depth_status: 'reported', quarantined: null,
    });
    const svg = renderToStaticMarkup(createElement(SnowfallChart, {
      daily: [p('2017-01-02', 70), p('2017-01-03', 75), p('2017-01-05', 80)], legMonths: [1],
    }));
    const d = /class="base-line" d="([^"]*)"|d="([^"]*)" class="base-line"/.exec(svg)!;
    const path = d[1] ?? d[2];
    expect((path.match(/M/g) ?? []).length).toBe(1); // 2nd to 3rd joined; 3rd to 5th not
  });

  it('draws a month missing from snow.csv as a gap, not a zero bar', () => {
    const svg = renderToStaticMarkup(createElement(SnowCoverChart, {
      cover: [
        { month: 1, snow_cover_pct: 90, cover_basis: 'reported' },
        { month: 7, snow_cover_pct: 0, cover_basis: 'absent_treated_as_zero' },
      ],
      legMonths: [1],
    }));
    expect(svg).toContain('Jan 2022: 90% snow cover (reported');
    expect(svg).toContain('Jul 2022: not in snow.csv. Counted as 0% in gold, drawn as a gap here.');
  });
});
