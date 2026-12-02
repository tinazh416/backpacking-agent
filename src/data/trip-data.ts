/**
 * Connect a trip to the warehouse: which resort each ski leg is, and how the
 * leg's research compares with the data. Reads state/ and gold; writes neither.
 */

import type { DuckDBConnection } from '@duckdb/node-api';
import { query } from './warehouse.js';
import { legResearch, openTrip, skiLegs, type TripView } from './trips.js';
import { matchResort, type ResortMatch, type ResortRef } from './resolve/match-resort.js';
import { resortFacts, type ResortFacts } from './reconcile/dataset.js';
import { reconcileLeg, type LegConditions } from './reconcile/conditions.js';

export interface SkiLegData {
  leg_id: string;
  location: string;
  start_date: string;
  duration_days: number;
  months: number[];
  match: ResortMatch;
  facts: ResortFacts | null;
  conditions: LegConditions | null;
}

export async function loadResortRefs(conn: DuckDBConnection): Promise<ResortRef[]> {
  return query<ResortRef>(conn, 'SELECT resort_id, original_name, resort_name, country FROM gold.dim_resort ORDER BY resort_id');
}

export function legMonths(trip: TripView, legId: string): number[] {
  const months = trip.days.filter((d) => d.leg_id === legId).map((d) => Number(d.date.slice(5, 7)));
  return [...new Set(months)].sort((a, b) => a - b);
}

export async function skiLegData(
  conn: DuckDBConnection, tripId: string, stateDir = 'state',
): Promise<SkiLegData[]> {
  const trip = openTrip(tripId, stateDir);
  const refs = await loadResortRefs(conn);
  const out: SkiLegData[] = [];
  for (const leg of skiLegs(trip)) {
    const match = matchResort(leg.location, refs);
    const months = legMonths(trip, leg.leg_id);
    const facts = match.status === 'matched' ? await resortFacts(conn, match.resort_id) : null;
    const conditions = facts
      ? reconcileLeg(leg.leg_id, months, legResearch(trip, leg.leg_id, 'conditions:'), facts)
      : null;
    out.push({
      leg_id: leg.leg_id, location: leg.location, start_date: leg.start_date,
      duration_days: leg.duration_days, months, match, facts, conditions,
    });
  }
  return out;
}
