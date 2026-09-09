/**
 * L4 — join the wardrobe onto the profile. REAL.
 *
 * Deterministic code, start to finish. No model call, no network, no prompt.
 * If this file ever wants a model, the attribute vocabulary is too loose --
 * `src/l4/sizing.ts` or the `satisfies` lists in the wardrobe -- and that is
 * what to fix instead.
 *
 * Order matters and is the order the rules are stated in:
 *   1. resolve laundry per leg, treating `possible` as `none`
 *   2. longest laundry-free run, ACROSS leg boundaries
 *   3. what the profile demands, per slot
 *   4. quantities, from the run and nothing else
 *   5. the join, then a disposition for whatever is short
 *   6. weights, carried and peak daily reported separately
 */

import { readFileSync } from 'node:fs';
import type {
  Day,
  Decision,
  Item,
  Leg,
  MatchResult,
  ProfileEntry,
  ResearchFinding,
  StageResult,
} from '../types.js';
import { wardrobeSchema } from '../schemas.js';
import {
  isDayKey,
  isLegKey,
  legsPrefix,
  matchKey,
  metaKey,
  requirementKey,
  tripPrefix,
} from '../store/keys.js';
import type { TripStore } from '../store/store.js';
import type { Trip } from '../types.js';
import { laundryDaysFor, longestLaundryFreeRun, resolveLaundryDetailed } from '../l4/laundry.js';
import { demandFrom, joinWardrobe, requirementsFrom } from '../l4/match.js';
import { weightReport } from '../l4/weight.js';
import { applyInventoryUpdates } from '../l4/inventory.js';

export function loadWardrobe(path = 'specs/wardrobe.json'): Item[] {
  const raw = JSON.parse(readFileSync(path, 'utf8'));
  const parsed = wardrobeSchema.safeParse(raw);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ');
    throw new Error(`${path} does not match the Item schema. ${issues}`);
  }
  return parsed.data.items as Item[];
}

export interface L4Output extends MatchResult {
  dry_run: { days: number; start: string; end: string; legs: string[] };
  escalations: string[];
  accommodation: { slot: string; rationale: string; legs: string[] }[];
  /** Contradictory laundry resolutions, recorded rather than settled quietly. */
  laundry_conflicts: string[];
  laundry_by_leg: Record<string, string>;
  /** Corrections to the wardrobe file that the traveller supplied. */
  inventory_applied: { item_id: string; action: string; reasoning: string }[];
  /** Corrections that could not be applied, and what was missing. */
  inventory_skipped: { item_id: string; why: string }[];
}

export async function runL4(
  store: TripStore,
  tripId: string,
  profile: ProfileEntry[],
): Promise<StageResult<L4Output>> {
  const trip = store.get<Trip>(metaKey(tripId));
  if (!trip) throw new Error('L4: no trip in state. L1 must run first.');

  const legs = store.keys(legsPrefix(tripId)).filter(isLegKey).map((k) => store.get<Leg>(k)!)
    .sort((a, b) => a.start_date.localeCompare(b.start_date));
  const days = store.keys(legsPrefix(tripId)).filter(isDayKey).map((k) => store.get<Day>(k)!)
    .sort((a, b) => a.date.localeCompare(b.date));

  // Research is append-only and keyed by as_of; the batches hold the findings.
  const research: ResearchFinding[] = store
    .keys(legsPrefix(tripId))
    .filter((k) => k.includes('#RESEARCH#'))
    .flatMap((k) => store.get<{ findings: ResearchFinding[] }>(k)?.findings ?? []);

  const decisions = store
    .keys(`${tripPrefix(tripId)}#DECISION`)
    .map((k) => store.get<Decision>(k)!)
    .filter(Boolean);

  const detailed = resolveLaundryDetailed(legs, research, decisions);
  const resolved = new Map([...detailed].map(([k, v]) => [k, v.value]));
  const laundryConflicts = [...detailed]
    .filter(([, v]) => v.conflictsWith.length > 0)
    .map(([legId, v]) => `${legId}: research says ${v.value} and ${v.conflictsWith.join(' and ')} on the same date; the most conservative was used.`);
  const run = longestLaundryFreeRun(laundryDaysFor(legs, days, resolved));

  const dayToLeg = new Map(days.map((d) => [d.day_id, d.leg_id]));
  const dayToDate = new Map(days.map((d) => [d.day_id, d.date]));

  const laundryDays = laundryDaysFor(legs, days, resolved);
  const demand = demandFrom(profile, dayToLeg, dayToDate, run);
  const requirements = requirementsFrom(tripId, demand, run, laundryDays);

  // The file is the baseline; decisions are the correction. Someone who bought
  // a jacket last week owns a jacket, whatever wardrobe.json says.
  const inventory = applyInventoryUpdates(loadWardrobe(), decisions);
  const wardrobe = inventory.items;
  const join = joinWardrobe(tripId, demand, requirements, wardrobe, legs, decisions);
  const weight = weightReport(join.carried, legs, days, trip.bag_capacity_grams, join.gaps, wardrobe);

  const output: L4Output = {
    matches: join.matches,
    requirements,
    gaps: join.gaps,
    weight,
    dry_run: { days: run.days, start: run.start, end: run.end, legs: run.legs },
    escalations: join.escalations,
    accommodation: join.accommodation,
    laundry_conflicts: laundryConflicts,
    laundry_by_leg: Object.fromEntries([...resolved]),
    inventory_applied: inventory.applied.map((u) => ({
      item_id: u.item_id,
      action: u.action,
      reasoning: u.reasoning,
    })),
    inventory_skipped: inventory.skipped.map((s) => ({ item_id: s.update.item_id, why: s.why })),
  };

  const keys: string[] = [matchKey(tripId)];
  store.put(matchKey(tripId), output, 'L4');
  for (const r of requirements) {
    const key = requirementKey(tripId, r.slot_role ?? r.item_id ?? 'unknown');
    if (store.has(key)) store.invalidate(key);
    store.put(key, r, 'L4');
    keys.push(key);
  }

  if (inventory.applied.length > 0) {
    console.log(
      `  [L4] wardrobe corrected by ${inventory.applied.length} decision(s): ` +
        inventory.applied.map((u) => `${u.item_id} ${u.action}`).join(', '),
    );
  }
  for (const s of inventory.skipped) console.error(`  [L4] inventory update skipped -- ${s.why}`);

  console.log(
    `  [L4] laundry-free run ${run.days}d across ${run.legs.length} leg(s)` +
      (run.days > 0 ? ` (${run.start} to ${run.end})` : '') +
      `; ${requirements.length} requirements, ${join.matches.length} matches, ${join.gaps.length} gaps`,
  );
  return { stage: 'L4', stubbed: false, keysWritten: keys, output };
}
