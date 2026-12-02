/**
 * Ski Resorts - Daily Snowfall (Sean Marjason, license unknown, local only).
 *
 * One file per resort; the resort is named only by the file name, which
 * source_file preserves. UTF-8 with a BOM, bare-CR line endings, values like
 * "8 cm", dates like "2-Jan-17". All kept exactly as they are.
 *
 * "Season Snowfall Total" is loaded under a neutral bronze name. What it
 * really is (a calendar-year running total) is decided in silver, with a test.
 */

import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import type { DuckDBConnection } from '@duckdb/node-api';
import { loadFile, type BronzeSource, type LoadResult } from './bronze.js';

export const SNOWFALL: BronzeSource = {
  source: 'resort-daily-snowfall',
  table: 'snowfall_daily',
  encoding: 'utf-8',
  columns: [
    { header: 'Date', column: 'date' },
    { header: '24 hr New Snow', column: 'new_snow_24h' },
    { header: 'Season Snowfall Total', column: 'season_snowfall_total' },
    { header: 'Base Depth', column: 'base_depth' },
  ],
};

export async function loadSnowfall(conn: DuckDBConnection, rawDir: string): Promise<LoadResult[]> {
  const dir = join(rawDir, 'kaggle/snowfall');
  const files = readdirSync(dir).filter((f) => f.endsWith('.csv')).sort();
  const out: LoadResult[] = [];
  for (const f of files) out.push(await loadFile(conn, SNOWFALL, join(dir, f), rawDir));
  return out;
}
