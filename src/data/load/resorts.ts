/**
 * Ski Resorts (Ulrik Thyge Pedersen, CC BY 4.0): resorts.csv.
 *
 * Read as latin-1 as the source suggests. In practice the file is pure ASCII:
 * every accent was already a literal "?" before we got it ("Me?ribel"). The
 * loader keeps the "?"; dim_resort keeps it as original_name.
 */

import { join } from 'node:path';
import type { DuckDBConnection } from '@duckdb/node-api';
import { loadFile, type BronzeSource, type LoadResult } from './bronze.js';

const HEADERS: [string, string][] = [
  ['ID', 'id'],
  ['Resort', 'resort'],
  ['Latitude', 'latitude'],
  ['Longitude', 'longitude'],
  ['Country', 'country'],
  ['Continent', 'continent'],
  ['Price', 'price'],
  ['Season', 'season'],
  ['Highest point', 'highest_point'],
  ['Lowest point', 'lowest_point'],
  ['Beginner slopes', 'beginner_slopes'],
  ['Intermediate slopes', 'intermediate_slopes'],
  ['Difficult slopes', 'difficult_slopes'],
  ['Total slopes', 'total_slopes'],
  ['Longest run', 'longest_run'],
  ['Snow cannons', 'snow_cannons'],
  ['Surface lifts', 'surface_lifts'],
  ['Chair lifts', 'chair_lifts'],
  ['Gondola lifts', 'gondola_lifts'],
  ['Total lifts', 'total_lifts'],
  ['Lift capacity', 'lift_capacity'],
  ['Child friendly', 'child_friendly'],
  ['Snowparks', 'snowparks'],
  ['Nightskiing', 'nightskiing'],
  ['Summer skiing', 'summer_skiing'],
];

export const RESORTS: BronzeSource = {
  source: 'ski-resorts',
  table: 'resorts',
  encoding: 'latin1',
  columns: HEADERS.map(([header, column]) => ({ header, column })),
};

export function loadResorts(conn: DuckDBConnection, rawDir: string): Promise<LoadResult> {
  return loadFile(conn, RESORTS, join(rawDir, 'kaggle/resorts/resorts.csv'), rawDir);
}
