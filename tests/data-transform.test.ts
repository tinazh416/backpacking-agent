/**
 * Silver and gold. Two halves:
 *
 * - Synthetic: a handful of rows built to trip each rule, run through the real
 *   loaders and the real sql/ files. Always runs.
 * - Real: the sql/tests assertions against data/warehouse, when a transformed
 *   warehouse is there. Raw data is gitignored, so this half skips elsewhere,
 *   and says so rather than passing silently.
 */

import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { WAREHOUSE_FILE, openWarehouse, query, type Warehouse } from '../src/data/warehouse.js';
import { loadAll } from '../src/data/load/index.js';
import { runTests, transform } from '../src/data/transform/run.js';
import { renderCard } from '../src/data/cards.js';
import { SOURCES } from '../src/data/sources.js';
import { writeSyntheticRaw as writeRaw } from './helpers/synthetic-kaggle.js';

describe('transform on synthetic data', () => {
  let raw: string;
  let wh: Warehouse;

  beforeAll(async () => {
    raw = mkdtempSync(join(tmpdir(), 'silver-'));
    writeRaw(raw);
    wh = await openWarehouse(join(raw, 'wh.duckdb'));
    await loadAll(wh.conn, raw);
    await transform(wh.conn);
  });

  afterAll(() => {
    wh.close();
    rmSync(raw, { recursive: true, force: true });
  });

  const snowfall = () =>
    query<Record<string, unknown>>(
      wh.conn,
      "SELECT strftime(date, '%Y-%m-%d') AS d, new_snow_cm, calendar_ytd_snowfall_cm, base_depth_cm, base_depth_status, ski_season FROM gold.fact_snowfall_daily ORDER BY date",
    );

  it('quarantines an implausible base depth but keeps that day\'s new snow', async () => {
    const day = (await snowfall()).find((r) => r.d === '2017-01-03');
    expect(day).toMatchObject({ new_snow_cm: 5, base_depth_cm: null, base_depth_status: 'quarantined_out_of_range' });
    const q = await query(wh.conn, "SELECT rule, raw_value, action, row_number FROM gold.quarantine WHERE rule = 'base_depth_out_of_range'");
    expect(q).toEqual([{ rule: 'base_depth_out_of_range', raw_value: '1689 cm', action: 'value_nulled', row_number: 2 }]);
  });

  it('treats a zero base before the season\'s first base as unknown, and a later zero as zero', async () => {
    const rows = await snowfall();
    expect(rows.find((r) => r.d === '2016-10-12')).toMatchObject({ base_depth_cm: null, base_depth_status: 'unknown_before_season_base' });
    expect(rows.find((r) => r.d === '2017-04-05')).toMatchObject({ base_depth_cm: 0, base_depth_status: 'reported' });
  });

  it('adds no rows for days the source did not report', async () => {
    expect(await snowfall()).toHaveLength(5);
  });

  it('names the season column for what it is, and proves it', async () => {
    const rows = await snowfall();
    expect(rows.find((r) => r.d === '2017-01-02')).toMatchObject({ calendar_ytd_snowfall_cm: 8, ski_season: '2016-17' });
    const ok = await runTests(wh.conn, 'sql/tests');
    expect(ok.find((t) => t.test === 'calendar_ytd_matches_daily_sum')?.failures).toBe(0);
  });

  it('catches a running total that is not calendar-year', async () => {
    // A ski-season total would carry 13 cm from November into January.
    await wh.conn.run("UPDATE silver.snowfall_daily SET calendar_ytd_snowfall_cm = 21 WHERE report_date = DATE '2017-01-02'");
    const bad = await runTests(wh.conn, 'sql/tests');
    expect(bad.find((t) => t.test === 'calendar_ytd_matches_daily_sum')?.failures).toBeGreaterThan(0);
    await transform(wh.conn); // full refresh puts it back
    const again = await runTests(wh.conn, 'sql/tests');
    expect(again.find((t) => t.test === 'calendar_ytd_matches_daily_sum')?.failures).toBe(0);
  });

  it('turns disguised missing values into NULL and counts them', async () => {
    const r = await query(wh.conn, 'SELECT season, price_day_pass FROM gold.dim_resort WHERE resort_id = 75');
    expect(r).toEqual([{ season: null, price_day_pass: null }]);
    const counts = await query(wh.conn, "SELECT rule, rows FROM gold.data_quality_summary WHERE rule LIKE 'disguised%' ORDER BY rule");
    expect(counts).toEqual([
      { rule: 'disguised_missing_price', rows: 1 },
      { rule: 'disguised_missing_season', rows: 1 },
    ]);
  });

  it('keeps the original name and repairs a readable one', async () => {
    const r = await query(wh.conn, 'SELECT original_name, resort_name, name_accent_lost FROM gold.dim_resort WHERE resort_id = 74');
    expect(r).toEqual([{ original_name: 'Val Thorens (Les 3 Valle?es)', resort_name: 'Val Thorens (Les 3 Vallees)', name_accent_lost: true }]);
  });

  it('puts each resort in the snow-cover cell that contains it', async () => {
    const r = await query(wh.conn, 'SELECT resort_id, grid_cell_id FROM gold.dim_resort WHERE resort_id IN (74, 218) ORDER BY 1');
    expect(r).toEqual([
      { resort_id: 74, grid_cell_id: '45.375,6.625' },
      { resort_id: 218, grid_cell_id: '37.875,-107.875' },
    ]);
  });

  it('fills a missing month with 0% and says it did', async () => {
    const r = await query(wh.conn, "SELECT strftime(month, '%m') AS m, snow_cover_pct, cover_basis FROM gold.resort_snow_cover_monthly WHERE resort_id = 74 ORDER BY month");
    expect(r).toEqual([
      { m: '01', snow_cover_pct: 99, cover_basis: 'reported' },
      { m: '02', snow_cover_pct: 0, cover_basis: 'absent_treated_as_zero' },
    ]);
  });

  it('excludes snow-cover rows off the grid or over 100%', async () => {
    const r = await query(wh.conn, "SELECT rule FROM gold.quarantine WHERE source_file LIKE '%snow.csv' ORDER BY rule");
    expect(r).toEqual([{ rule: 'off_grid_cell_centre' }, { rule: 'snow_cover_out_of_range' }]);
  });

  it('flags, but keeps, a resort whose cell never has snow', async () => {
    const r = await query(wh.conn, 'SELECT resort_id, latitude, location_suspect FROM gold.dim_resort WHERE location_suspect');
    expect(r).toEqual([{ resort_id: 76, latitude: 10, location_suspect: true }]);
  });

  it('starts the ski season on 1 July', async () => {
    const r = await query(wh.conn, "SELECT strftime(date, '%Y-%m-%d') AS d, ski_season FROM gold.dim_date WHERE date IN ('2016-06-30', '2016-07-01', '2017-02-14') ORDER BY date");
    expect(r.map((x: Record<string, unknown>) => x.ski_season)).toEqual(['2015-16', '2016-17', '2016-17']);
  });

  it('marks the unknown-license card local use only, and lists counts by rule', async () => {
    const card = await renderCard(wh.conn, SOURCES.find((s) => s.source === 'resort-daily-snowfall')!);
    expect(card).toContain('LOCAL USE ONLY');
    expect(card).toContain('| base_depth_out_of_range | value_nulled | 1 |');
    expect(card).toContain('| zero_base_before_season_start | value_nulled | 1 |');
  });
});

async function hasGold(): Promise<boolean> {
  if (!existsSync(WAREHOUSE_FILE)) return false;
  const wh = await openWarehouse(WAREHOUSE_FILE, true);
  try {
    return (await query(wh.conn, "SELECT 1 FROM duckdb_tables() WHERE schema_name = 'gold'")).length > 0;
  } finally {
    wh.close();
  }
}

describe.skipIf(!(await hasGold()))('transform on the real Kaggle data (run npm run data:load && npm run data:transform first)', () => {
  let wh: Warehouse;
  beforeAll(async () => {
    wh = await openWarehouse(WAREHOUSE_FILE, true);
  });
  afterAll(() => wh.close());

  it('passes every sql/tests assertion, including calendar YTD = cumulative daily new snow', async () => {
    const results = await runTests(wh.conn, 'sql/tests');
    expect(results.filter((t) => t.failures > 0)).toEqual([]);
    expect(results.map((t) => t.test)).toContain('calendar_ytd_matches_daily_sum');
  });

  it('quarantines Jackson Hole 2009-02-14 = 1689 cm', async () => {
    const r = await query(
      wh.conn,
      "SELECT q.rule, q.raw_value FROM gold.quarantine q JOIN gold.fact_snowfall_daily f USING (source_file, row_number) WHERE f.snowfall_resort = 'Jackson Hole - Wyoming' AND f.date = DATE '2009-02-14'",
    );
    expect(r).toEqual([{ rule: 'base_depth_out_of_range', raw_value: '1689 cm' }]);
  });
});
