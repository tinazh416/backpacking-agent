/**
 * What the warehouse says about one resort, read from gold only.
 */

import type { DuckDBConnection } from '@duckdb/node-api';
import { query } from '../warehouse.js';
import { SOURCES } from '../sources.js';

export interface ResortFacts {
  resort: {
    resort_id: number;
    resort_name: string;
    original_name: string;
    country: string;
    highest_point_m: number | null;
    lowest_point_m: number | null;
    grid_cell_id: string;
    location_suspect: boolean;
    snowfall_resort: string | null;
    latitude: number;
    longitude: number;
  };
  /** All twelve months of 2022 for the resort's cell. */
  snow_cover: { month: number; snow_cover_pct: number; cover_basis: string }[];
  /** Per calendar month across every season in the file. Empty if the resort has no daily data. */
  snowfall_by_month: {
    month: number;
    reported_days: number;
    seasons: number;
    mean_new_snow_cm: number;
    base_depth_p10_cm: number | null;
    base_depth_median_cm: number | null;
    base_depth_p90_cm: number | null;
    base_depth_unknown_days: number;
  }[];
  sources: { source: string; license: string; local_only: boolean; card: string }[];
}

export async function resortFacts(conn: DuckDBConnection, resortId: number): Promise<ResortFacts | null> {
  const [resort] = await query<ResortFacts['resort']>(
    conn,
    `SELECT resort_id, resort_name, original_name, country, highest_point_m, lowest_point_m,
            grid_cell_id, location_suspect, snowfall_resort, latitude, longitude
     FROM gold.dim_resort WHERE resort_id = ?`,
    [resortId],
  );
  if (!resort) return null;

  const snow_cover = await query<ResortFacts['snow_cover'][number]>(
    conn,
    `SELECT month(month)::INTEGER AS month, snow_cover_pct, cover_basis
     FROM gold.resort_snow_cover_monthly WHERE resort_id = ? ORDER BY month`,
    [resortId],
  );

  const snowfall_by_month = await query<ResortFacts['snowfall_by_month'][number]>(
    conn,
    `SELECT month(date)::INTEGER AS month,
            count(*)::INTEGER AS reported_days,
            count(DISTINCT ski_season)::INTEGER AS seasons,
            round(avg(new_snow_cm), 1) AS mean_new_snow_cm,
            quantile_cont(base_depth_cm, 0.1)::INTEGER AS base_depth_p10_cm,
            median(base_depth_cm)::INTEGER AS base_depth_median_cm,
            quantile_cont(base_depth_cm, 0.9)::INTEGER AS base_depth_p90_cm,
            count(*) FILTER (WHERE base_depth_cm IS NULL)::INTEGER AS base_depth_unknown_days
     FROM gold.fact_snowfall_daily WHERE resort_id = ? GROUP BY ALL ORDER BY month`,
    [resortId],
  );

  const used = new Set(['ski-resorts', ...(snowfall_by_month.length ? ['resort-daily-snowfall'] : [])]);
  const sources = SOURCES.filter((s) => used.has(s.source)).map((s) => ({
    source: s.source, license: s.license, local_only: s.local_only, card: `data/cards/${s.source}.md`,
  }));
  return { resort, snow_cover, snowfall_by_month, sources };
}
