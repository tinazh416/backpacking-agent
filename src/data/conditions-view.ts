/**
 * What the conditions page draws, per ski leg. Built from gold only.
 *
 * Two series:
 * - Monthly snow cover for the resort's grid cell, all twelve months, with
 *   cover_basis saying which months were in the file and which were missing
 *   and counted as 0%.
 * - Daily snowfall for the leg's calendar months in every season on file, one
 *   row per REPORTED day. Unreported days are not rows, so a chart that draws
 *   only consecutive days as connected cannot interpolate across them.
 *   Quarantined base depths come back with their raw value and rule, so they
 *   can be drawn as marked points rather than silently dropped.
 */

import type { DuckDBConnection } from '@duckdb/node-api';
import { query } from './warehouse.js';
import { skiLegData, type SkiLegData } from './trip-data.js';

export interface DailyPoint {
  date: string;
  ski_season: string;
  new_snow_cm: number;
  base_depth_cm: number | null;
  base_depth_status: string;
  /** For a quarantined or nulled base depth: what the file said, and why it is not used. */
  quarantined: { raw_value: string; rule: string } | null;
}

export interface LegConditionsView extends SkiLegData {
  daily: DailyPoint[];
}

export async function conditionsView(
  conn: DuckDBConnection, tripId: string, stateDir: string,
): Promise<LegConditionsView[]> {
  const legs = await skiLegData(conn, tripId, stateDir);
  const out: LegConditionsView[] = [];
  for (const leg of legs) {
    const daily = leg.match.status === 'matched' && leg.months.length
      ? await query<DailyPoint & { q_raw: string | null; q_rule: string | null }>(conn,
          `SELECT strftime(f.date, '%Y-%m-%d') AS date, f.ski_season, f.new_snow_cm, f.base_depth_cm,
                  f.base_depth_status, q.raw_value AS q_raw, q.rule AS q_rule
           FROM gold.fact_snowfall_daily f
           LEFT JOIN gold.quarantine q
             ON q.source_file = f.source_file AND q.row_number = f.row_number AND q.column_name = 'base_depth'
           WHERE f.resort_id = ? AND month(f.date) IN (${leg.months.map((m) => Math.trunc(Number(m))).join(', ')})
           ORDER BY f.date`,
          [leg.match.resort_id])
      : [];
    out.push({
      ...leg,
      daily: daily.map(({ q_raw, q_rule, ...p }) => ({
        ...p, quarantined: q_rule ? { raw_value: q_raw ?? '', rule: q_rule } : null,
      })),
    });
  }
  return out;
}
