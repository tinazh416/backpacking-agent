/**
 * Every bronze loader, in one call. Used by `npm run data:load` and the tests.
 */

import type { DuckDBConnection } from '@duckdb/node-api';
import { ensureBronze, type LoadResult } from './bronze.js';
import { RESORTS, loadResorts } from './resorts.js';
import { SNOW_COVER, loadSnowCover } from './snow-cover.js';
import { SNOWFALL, loadSnowfall } from './snowfall.js';

export const BRONZE_SOURCES = [RESORTS, SNOW_COVER, SNOWFALL];

export async function loadAll(conn: DuckDBConnection, rawDir: string): Promise<LoadResult[]> {
  await ensureBronze(conn, BRONZE_SOURCES);
  return [
    await loadResorts(conn, rawDir),
    await loadSnowCover(conn, rawDir),
    ...(await loadSnowfall(conn, rawDir)),
  ];
}
