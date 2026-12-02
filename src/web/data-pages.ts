/**
 * Where the coverage and conditions pages find a trip.
 *
 * The same lookup order as the rest of the app (visitor state, then published
 * state) and the same trip-id rule, imported rather than copied: a second
 * definition of what a valid trip id is would be a second source of truth for
 * the isolation boundary. Both pages open the trip read-only, from either
 * directory. They read what is on disk; a run in progress shows up as it
 * flushes.
 */

import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { STATE_DIR, isTripId } from './jobs.js';
import { openTrip, type TripView } from '../data/trips.js';

export function openTripForPage(tripId: string): { trip: TripView; stateDir: string } | null {
  if (!isTripId(tripId)) return null;
  for (const dir of [STATE_DIR, process.env.PUBLISHED_DIR]) {
    if (dir !== undefined && existsSync(join(dir, `${tripId}.json`))) {
      return { trip: openTrip(tripId, dir), stateDir: dir };
    }
  }
  return null;
}
