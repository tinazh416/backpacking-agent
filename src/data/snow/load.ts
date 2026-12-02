/**
 * Gather what computeLegSnow needs for every ski leg of a trip: the matched
 * resort and its gold data, the leg's days, its coverage cells, the file
 * hashes, and which research disagrees with the dataset on the band.
 * Reads trip state and gold; writes nothing.
 */

import type { DuckDBConnection } from '@duckdb/node-api';
import { query } from '../warehouse.js';
import { openTrip } from '../trips.js';
import { skiLegData } from '../trip-data.js';
import { computeCoverage } from '../coverage.js';
import { researchKey } from '../../store/keys.js';
import { computeLegSnow, type LegSnowExposure } from './exposure.js';
import { SNOW_TOPIC, type SnowHashes } from './findings.js';

export interface LegSnowContext {
  exposure: LegSnowExposure;
  hashes: SnowHashes;
  /** Research record keys whose figures disagree with the band this uses. */
  conflicts: string[];
}

const SKI = new Set(['ski_resort_day', 'ski_resort_day_beginner']);
const BAND_QUANTITIES = new Set(['base elevation (m)', 'top elevation (m)', 'base snow depth (cm)']);

export async function tripSnowExposure(conn: DuckDBConnection, tripId: string, stateDir = 'state'): Promise<LegSnowContext[]> {
  const trip = openTrip(tripId, stateDir);
  const cells = computeCoverage(trip).cells;
  const hashOf = async (file: string) =>
    (await query<{ h: string }>(conn, 'SELECT file_sha256 AS h FROM gold.load_log WHERE source_file = ?', [file]))[0]?.h ?? 'unknown';
  const resortsCsv = await hashOf('kaggle/resorts/resorts.csv');
  const snowCsv = await hashOf('kaggle/resorts/snow.csv');

  const out: LegSnowContext[] = [];
  for (const leg of await skiLegData(conn, tripId, stateDir)) {
    const f = leg.facts;
    const snowfallFile = f?.resort.snowfall_resort ? `kaggle/snowfall/${f.resort.snowfall_resort}.csv` : null;
    const exposure = computeLegSnow({
      leg_id: leg.leg_id,
      location: leg.location,
      days: trip.days.filter((d) => d.leg_id === leg.leg_id).sort((a, b) => a.date.localeCompare(b.date))
        .map((d) => ({ day_id: d.day_id, date: d.date, ski_day: d.activity_type.some((a) => SKI.has(a)) })),
      resort: f ? {
        resort_id: f.resort.resort_id, resort_name: f.resort.resort_name, lowest_point_m: f.resort.lowest_point_m,
        highest_point_m: f.resort.highest_point_m, grid_cell_id: f.resort.grid_cell_id, location_suspect: f.resort.location_suspect,
        latitude: f.resort.latitude, longitude: f.resort.longitude,
      } : null,
      cover: f?.snow_cover ?? [],
      base_by_month: f?.snowfall_by_month ?? [],
      cells: cells.filter((c) => c.leg_id === leg.leg_id),
    });
    const conflicts = [...new Set((leg.conditions?.comparisons ?? [])
      .filter((c) => c.verdict === 'disagree' && BAND_QUANTITIES.has(c.quantity))
      .flatMap((c) => c.research.map((r) => r.research_key)))].sort();
    out.push({
      exposure,
      hashes: { resorts_csv: resortsCsv, snow_csv: snowCsv, snowfall_csv: snowfallFile ? { file: snowfallFile, sha256: await hashOf(snowfallFile) } : null },
      conflicts,
    });
  }
  return out;
}

/** The research key a snow batch for this leg would have on a given day. */
export const snowResearchKey = (tripId: string, legId: string, asOf: string) => researchKey(tripId, legId, SNOW_TOPIC, asOf);
