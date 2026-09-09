/**
 * The longest run of consecutive days with no laundry, across leg boundaries.
 *
 * Pure functions. No model, no network, no store. Quantities come from here and
 * from nowhere else -- never from trip length, never from a model.
 *
 * The mistake this exists to prevent is computing the run per leg. A six-week
 * trip through three bases with no machine has one twenty-day run, not three
 * seven-day ones, and the per-leg answer is wrong in the direction that leaves
 * someone short.
 */

import type { Day, Decision, LaundryAccess, Leg, ResearchFinding } from '../types.js';

export interface LaundryDay {
  date: string;
  leg_id: string;
  hasLaundry: boolean;
}

export interface DryRun {
  days: number;
  /** Empty strings when the run is zero-length. */
  start: string;
  end: string;
  /** Legs the run touches, in date order. More than one is the normal case. */
  legs: string[];
}

const EMPTY: DryRun = { days: 0, start: '', end: '', legs: [] };

/**
 * Least access first. Used to break a tie between contradictory resolutions:
 * being wrong toward "more laundry" leaves someone short, being wrong toward
 * less only costs a little weight.
 */
const CONSERVATISM: LaundryAccess[] = ['none', 'possible', 'occasional', 'frequent'];

export interface LaundryResolution {
  value: LaundryAccess;
  /** Other values resolved for the same leg on the same date, if any. */
  conflictsWith: LaundryAccess[];
  as_of?: string;
  /** Where the value came from. A decision outranks research outranks the leg. */
  source: 'decision' | 'research' | 'leg';
}

/**
 * `possible` means nobody has checked, and sizing treats that as `none`. A
 * research record keyed by a later `as_of` overrides it; research is
 * append-only, so the most recent date wins rather than the last one written.
 *
 * Two resolutions sharing the most recent date and disagreeing is a
 * contradiction, and contradictions are never resolved silently. Take the most
 * conservative and report the disagreement. The first real L2 run produced
 * exactly this on two legs -- "occasional" and "possible" for Tignes, "frequent"
 * and "occasional" for the Annecy Christmas week -- and before this the answer
 * came down to array order.
 */
export function resolveLaundryFor(
  leg: Leg,
  research: ResearchFinding[],
  decisions: Decision[] = [],
): LaundryResolution {
  // A decision outranks everything. Someone phoned the accommodation; that beats
  // an inference from a booking page, whatever its as_of. Without this a
  // decision is inert -- L5 recorded a confirmed washer/dryer at Chamonix and
  // the arithmetic never saw it, which makes "decisions replay into L4" untrue.
  const decided = decisions.filter(
    (d) => d.resolves?.field === 'laundry_access' && d.resolves.leg_id === leg.leg_id,
  );
  if (decided.length > 0) {
    const values = [...new Set(decided.map((d) => d.resolves!.value))];
    values.sort((a, b) => CONSERVATISM.indexOf(a) - CONSERVATISM.indexOf(b));
    return { value: values[0]!, conflictsWith: values.slice(1), source: 'decision' };
  }

  const resolutions = research.filter(
    (f) => f.leg_id === leg.leg_id && f.resolves?.field === 'laundry_access',
  );

  if (resolutions.length === 0) {
    return {
      value: leg.laundry_access === 'possible' ? 'none' : leg.laundry_access,
      conflictsWith: [],
      source: 'leg',
    };
  }

  const latestDate = resolutions.map((f) => f.as_of).sort().at(-1)!;
  const sameDate = resolutions.filter((f) => f.as_of === latestDate);
  const values = [...new Set(sameDate.map((f) => f.resolves!.value as LaundryAccess))];
  values.sort((a, b) => CONSERVATISM.indexOf(a) - CONSERVATISM.indexOf(b));

  return {
    value: values[0]!,
    conflictsWith: values.slice(1),
    as_of: latestDate,
    source: 'research',
  };
}

export function effectiveLaundryAccess(
  leg: Leg,
  research: ResearchFinding[],
  decisions: Decision[] = [],
): LaundryAccess {
  return resolveLaundryFor(leg, research, decisions).value;
}

/**
 * Which days have laundry. `occasional` counts: rationed or paid access is
 * still access, and the run only cares whether the count resets.
 */
export function laundryDaysFor(
  legs: Leg[],
  days: Day[],
  resolved: Map<string, LaundryAccess>,
): LaundryDay[] {
  const access = new Map<string, LaundryAccess>();
  for (const leg of legs) {
    const r = resolved.get(leg.leg_id);
    access.set(leg.leg_id, r ?? (leg.laundry_access === 'possible' ? 'none' : leg.laundry_access));
  }

  return days.map((d) => {
    const a = access.get(d.leg_id) ?? 'none';
    return { date: d.date, leg_id: d.leg_id, hasLaundry: a === 'frequent' || a === 'occasional' };
  });
}

/** Resolutions per leg, read off research rather than passed in by hand. */
export function resolveLaundry(legs: Leg[], research: ResearchFinding[]): Map<string, LaundryAccess> {
  return new Map(legs.map((leg) => [leg.leg_id, effectiveLaundryAccess(leg, research)]));
}

/** The same, with the disagreements kept so L5 can surface them. */
export function resolveLaundryDetailed(
  legs: Leg[],
  research: ResearchFinding[],
  decisions: Decision[] = [],
): Map<string, LaundryResolution> {
  return new Map(legs.map((leg) => [leg.leg_id, resolveLaundryFor(leg, research, decisions)]));
}

/**
 * The longest run of days *on which this slot is needed* with no laundry in
 * between. A day with no laundry where the slot is not needed neither adds to
 * the count nor resets it -- the dirty ones are still in the bag.
 *
 * Sizing every slot off the trip-level run is wrong, and wrong in the worst
 * direction: the first real run of the full pipeline sized everyday_socks at
 * ZERO because none of the twenty days that needed them fell inside the
 * fourteen-day window that happened to be the longest dry stretch.
 */
export function slotDryRun(neededDates: Set<string>, days: LaundryDay[]): number {
  const ordered = [...days].sort((a, b) => a.date.localeCompare(b.date));
  let best = 0;
  let count = 0;
  for (const day of ordered) {
    if (day.hasLaundry) count = 0;
    else if (neededDates.has(day.date)) {
      count++;
      if (count > best) best = count;
    }
  }
  return best;
}

export function longestLaundryFreeRun(days: LaundryDay[]): DryRun {
  if (days.length === 0) return EMPTY;

  // Date order, not input order. Legs arrive sorted but days within a store
  // scan do not have to be, and a run computed over shuffled days is silently
  // wrong rather than obviously wrong.
  const ordered = [...days].sort((a, b) => a.date.localeCompare(b.date));

  let best = EMPTY;
  let runStart = -1;

  const close = (endIndex: number) => {
    if (runStart < 0) return;
    const length = endIndex - runStart + 1;
    // Strictly greater, so the earliest of two equal runs is the one reported.
    if (length > best.days) {
      const slice = ordered.slice(runStart, endIndex + 1);
      const legs: string[] = [];
      for (const d of slice) if (legs[legs.length - 1] !== d.leg_id) legs.push(d.leg_id);
      best = { days: length, start: slice[0].date, end: slice[slice.length - 1].date, legs };
    }
    runStart = -1;
  };

  ordered.forEach((day, i) => {
    if (day.hasLaundry) close(i - 1);
    else if (runStart < 0) runStart = i;
  });
  close(ordered.length - 1);

  return best;
}
