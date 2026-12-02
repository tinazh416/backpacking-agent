/**
 * Bronze loading. Runs against small synthetic files that reproduce each real
 * quirk, because data/raw is gitignored and a test that needs it would skip
 * everywhere but one laptop.
 *
 * What is being held: the loaders change no value, and loading twice changes
 * no table.
 */

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { openWarehouse, query, type Warehouse } from '../src/data/warehouse.js';
import { loadAll, BRONZE_SOURCES } from '../src/data/load/index.js';
import { parseCsv } from '../src/data/load/csv.js';
import { RESORTS } from '../src/data/load/resorts.js';

const RESORTS_HEADER = RESORTS.columns.map((c) => c.header).join(',');

function writeRaw(raw: string): void {
  mkdirSync(join(raw, 'kaggle/resorts'), { recursive: true });
  mkdirSync(join(raw, 'kaggle/snowfall'), { recursive: true });
  const blank = Array(RESORTS.columns.length - 8).fill('').join(',');
  const resorts = [
    RESORTS_HEADER,
    `74,Val Thorens (Les 3 Valle?es),45.29,6.58,France,Europe,61,November - May,${blank}`,
    // a latin-1 byte the real file does not have, to prove it survives as one character
    `75,Meéribel,45.39,6.56,France,Europe,0,"Unknown",${blank}`,
    `76,Ragged,1,2`,
  ].join('\r\n');
  writeFileSync(join(raw, 'kaggle/resorts/resorts.csv'), Buffer.from(resorts + '\r\n', 'latin1'));
  writeFileSync(
    join(raw, 'kaggle/resorts/snow.csv'),
    'Month,Latitude,Longitude,Snow\n2022-12-01,45.125,6.625,95.28\n',
  );
  const snowfall = '﻿Date,24 hr New Snow,Season Snowfall Total,Base Depth\r2-Jan-17,8 cm,8 cm,74 cm\r14-Feb-09,3 cm,351 cm,1689 cm\r';
  writeFileSync(join(raw, 'kaggle/snowfall/Telluride - Colorado.csv'), snowfall, 'utf8');
}

async function snapshot(conn: Warehouse['conn']): Promise<Record<string, unknown[]>> {
  const out: Record<string, unknown[]> = {};
  for (const t of ['_load_log', ...BRONZE_SOURCES.map((s) => s.table)]) {
    out[t] = await query(conn, `SELECT * FROM bronze.${t} ORDER BY ALL`);
  }
  return out;
}

describe('parseCsv', () => {
  it('ends records on CR, LF and CRLF alike', () => {
    expect(parseCsv('a,b\rc,d\ne,f\r\ng,h')).toEqual([['a', 'b'], ['c', 'd'], ['e', 'f'], ['g', 'h']]);
  });

  it('keeps commas inside quotes and trims nothing', () => {
    expect(parseCsv('x," Nov - May, Jun - Aug ", 8 cm \n')).toEqual([['x', ' Nov - May, Jun - Aug ', ' 8 cm ']]);
  });
});

describe('bronze loaders', () => {
  let raw: string;
  let wh: Warehouse;

  beforeEach(async () => {
    raw = mkdtempSync(join(tmpdir(), 'bronze-'));
    writeRaw(raw);
    wh = await openWarehouse(join(raw, 'wh.duckdb'));
  });

  afterEach(() => {
    wh.close();
    rmSync(raw, { recursive: true, force: true });
  });

  it('copies snowfall values unchanged through a BOM and bare-CR line endings', async () => {
    await loadAll(wh.conn, raw);
    const rows = await query(wh.conn, 'SELECT * FROM bronze.snowfall_daily ORDER BY row_number');
    expect(rows).toHaveLength(2);
    expect(rows[1]).toMatchObject({
      date: '14-Feb-09',
      new_snow_24h: '3 cm',
      season_snowfall_total: '351 cm',
      base_depth: '1689 cm',
      source_file: 'kaggle/snowfall/Telluride - Colorado.csv',
      row_number: 2,
    });
  });

  it('keeps broken accents, disguised missing values and ragged rows as they are', async () => {
    await loadAll(wh.conn, raw);
    const rows = await query<Record<string, unknown>>(wh.conn, 'SELECT * FROM bronze.resorts ORDER BY row_number');
    expect(rows.map((r) => r.resort)).toEqual(['Val Thorens (Les 3 Valle?es)', 'Meéribel', 'Ragged']);
    expect(rows[1]).toMatchObject({ price: '0', season: 'Unknown' });
    expect(rows[2]).toMatchObject({ field_count: 4, latitude: '1', country: null });
  });

  it('records load metadata on every row', async () => {
    await loadAll(wh.conn, raw);
    const meta = await query<Record<string, unknown>>(
      wh.conn,
      'SELECT source_file, file_sha256, row_number, loaded_at FROM bronze.snow_cover',
    );
    expect(meta[0].source_file).toBe('kaggle/resorts/snow.csv');
    expect(String(meta[0].file_sha256)).toMatch(/^[0-9a-f]{64}$/);
    expect(meta[0].row_number).toBe(1);
    expect(Number.isNaN(Date.parse(String(meta[0].loaded_at)))).toBe(false);
  });

  it('leaves every table unchanged when loaded twice', async () => {
    const first = await loadAll(wh.conn, raw);
    const before = await snapshot(wh.conn);
    const second = await loadAll(wh.conn, raw);
    expect(first.every((r) => r.status === 'loaded')).toBe(true);
    expect(second.every((r) => r.status === 'skipped')).toBe(true);
    expect(await snapshot(wh.conn)).toEqual(before);
  });

  it('refuses a file whose header changed, and loads none of it', async () => {
    writeFileSync(join(raw, 'kaggle/resorts/snow.csv'), 'Month,Lat,Longitude,Snow\n2022-12-01,1,2,3\n');
    await expect(loadAll(wh.conn, raw)).rejects.toThrow(/header column 2 is "Lat", expected "Latitude"/);
    expect(await query(wh.conn, 'SELECT * FROM bronze.snow_cover')).toEqual([]);
  });
});
