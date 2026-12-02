/**
 * Read-only access to trip state for the data layer. Opens the store with
 * readOnly = true, so nothing here can write to state/ even by mistake.
 */

import { TripStore } from '../store/store.js';
import { isDayKey, isLegKey, legKey, legsPrefix } from '../store/keys.js';
import type { Day, Leg, ResearchFinding } from '../types.js';

export interface ResearchRecord {
  key: string;
  leg_id: string;
  topic: string;
  as_of: string;
  written_by: string;
  written_at: string;
  findings: ResearchFinding[];
}

export interface TripView {
  store: TripStore;
  legs: Leg[];
  days: Day[];
}

export const SKI_ACTIVITIES: ReadonlySet<string> = new Set(['ski_resort_day', 'ski_resort_day_beginner']);

export function openTrip(tripId: string, stateDir = 'state'): TripView {
  const store = new TripStore(tripId, stateDir, true);
  const keys = store.keys(legsPrefix(tripId));
  return {
    store,
    legs: keys.filter(isLegKey).map((k) => store.get<Leg>(k)!),
    days: keys.filter(isDayKey).map((k) => store.get<Day>(k)!),
  };
}

/** A ski leg is one with at least one lift-served ski day. Not a location test. */
export function skiLegs(trip: TripView): Leg[] {
  const ids = new Set(
    trip.days.filter((d) => d.activity_type.some((a) => SKI_ACTIVITIES.has(a))).map((d) => d.leg_id),
  );
  return trip.legs.filter((l) => ids.has(l.leg_id));
}

/** Every research record for a leg, newest as_of first. Older ones are kept, never collapsed. */
export function legResearch(trip: TripView, legId: string, topicPrefix?: string): ResearchRecord[] {
  const prefix = `${legKey(trip.store.tripId, legId)}#RESEARCH`;
  return trip.store
    .all()
    .filter((r) => r.key.startsWith(prefix + '#'))
    .map((r) => {
      const v = r.value as { leg_id: string; topic: string; as_of: string; findings?: ResearchFinding[] };
      return {
        key: r.key, leg_id: v.leg_id, topic: v.topic, as_of: v.as_of,
        written_by: r.written_by, written_at: r.written_at, findings: v.findings ?? [],
      };
    })
    .filter((r) => !topicPrefix || r.topic.startsWith(topicPrefix))
    .sort((a, b) => b.as_of.localeCompare(a.as_of) || a.topic.localeCompare(b.topic));
}
