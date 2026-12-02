/**
 * Ski Resorts (Ulrik Thyge Pedersen, CC BY 4.0): snow.csv.
 *
 * Monthly snow cover per 0.25-degree grid cell, about 820k rows. Months with
 * no cover are simply absent; that is a silver concern, not a loader one.
 */

import { join } from 'node:path';
import type { DuckDBConnection } from '@duckdb/node-api';
import { loadFile, type BronzeSource, type LoadResult } from './bronze.js';

export const SNOW_COVER: BronzeSource = {
  source: 'ski-resorts',
  table: 'snow_cover',
  encoding: 'utf-8',
  columns: [
    { header: 'Month', column: 'month' },
    { header: 'Latitude', column: 'latitude' },
    { header: 'Longitude', column: 'longitude' },
    { header: 'Snow', column: 'snow' },
  ],
};

export function loadSnowCover(conn: DuckDBConnection, rawDir: string): Promise<LoadResult> {
  return loadFile(conn, SNOW_COVER, join(rawDir, 'kaggle/resorts/snow.csv'), rawDir);
}
