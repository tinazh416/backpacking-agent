/**
 * L4 — join the wardrobe onto the profile.
 *
 * STUB. Hardcoded matches, requirements, gaps and weights. The wardrobe is
 * loaded and validated for real, because that is where the schema either fits
 * the file or does not, but nothing here is computed yet.
 *
 * L4 never calls a model, stubbed or real. It is pure functions over records.
 * If this file ever wants a model, the attribute vocabulary is too loose and
 * that is what needs fixing.
 *
 * NOT YET BUILT, and the order to build it in:
 *   1. longest laundry-free run, across leg boundaries  <- first, per CLAUDE.md
 *   2. quantity arithmetic from that run, plus a buffer
 *   3. capability-to-item matching with a match_score threshold
 *   4. disposition rules (buy_before / buy_en_route / rent / substitute)
 *   5. weight sums, carried vs peak daily carry
 */

import { readFileSync } from 'node:fs';
import type { Gap, Item, MatchResult, ProfileEntry, Requirement, StageResult } from '../types.js';
import { wardrobeSchema } from '../schemas.js';
import { matchKey, requirementKey } from '../store/keys.js';
import type { TripStore } from '../store/store.js';

export function loadWardrobe(path = 'specs/wardrobe.json'): Item[] {
  const raw = JSON.parse(readFileSync(path, 'utf8'));
  const parsed = wardrobeSchema.safeParse(raw);
  if (!parsed.success) {
    const issues = parsed.error.issues
      .map((i) => `${i.path.join('.')}: ${i.message}`)
      .join('; ');
    throw new Error(`${path} does not match the Item schema. ${issues}`);
  }
  return parsed.data.items as Item[];
}

/**
 * Placeholder. The real one walks days in date order across all legs, treating
 * laundry_access "possible" as "none" until L2.1 confirms, and returns the
 * longest run with no laundry — crossing leg boundaries, which is the case the
 * naive per-leg version gets wrong.
 *
 * This is the first thing to write a unit test for, against the France fixture.
 */
function longestLaundryFreeRun(): { days: number; stubbed: true } {
  return { days: 21, stubbed: true };
}

export async function runL4(
  store: TripStore,
  tripId: string,
  profile: ProfileEntry[],
): Promise<StageResult<MatchResult>> {
  const wardrobe = loadWardrobe();
  const run = longestLaundryFreeRun();

  // Hardcoded. Every number below is placeholder data, not a computation.
  const requirements: Requirement[] = [
    {
      trip_id: tripId,
      slot_role: 'baselayer top',
      qty_required: run.days > 14 ? 4 : 3,
      basis: 'laundry-cycle',
      longest_dry_run_days: run.days,
      rationale: 'STUB. Real value comes from the longest laundry-free run across leg boundaries, plus a buffer.',
      confidence: 0.2,
    },
    {
      trip_id: tripId,
      slot_role: 'presentable upper body for video calls',
      qty_required: 2,
      basis: 'stated-default',
      rationale: 'STUB. Sized against work days, not against the number of professional days.',
      confidence: 0.2,
    },
    {
      trip_id: tripId,
      slot_role: 'power adapter for local outlets',
      qty_required: 1,
      basis: 'one-per-trip',
      rationale: 'STUB.',
      confidence: 0.2,
    },
  ];

  const gaps: Gap[] = [
    {
      trip_id: tripId,
      capability_needed: 'waterproof shell, hood, taped seams',
      recommendation: 'rent',
      reasoning: 'STUB. Needed on ski legs only and rents easily at the resort, so rent is preferred over buy.',
      sourcing_window: 'val-thorens',
    },
    {
      trip_id: tripId,
      capability_needed: 'power adapter for local outlets',
      recommendation: 'buy_en_route',
      reasoning: 'STUB. Trivially replaceable locally.',
      sourcing_window: 'chamonix',
    },
    {
      trip_id: tripId,
      capability_needed: 'prescription medication',
      recommendation: 'buy_before',
      reasoning: 'STUB. replaceable_locally is "no", so this is buy_before regardless of cost.',
    },
    {
      trip_id: tripId,
      capability_needed: 'helmet',
      recommendation: 'rent',
      reasoning: 'STUB. Whether this is a gap at all depends on the unanswered question about UCPA inclusions.',
      sourcing_window: 'val-thorens',
    },
  ];

  const result: MatchResult = {
    matches: [],
    requirements,
    gaps,
    weight: {
      carried_grams: 11_400,
      peak_daily_carry_grams: 3_200,
      peak_daily_carry_day: 'chamonix-d02',
      capacity_grams: 12_000,
      over_capacity_grams: 0,
    },
  };

  const keys: string[] = [];
  store.put(matchKey(tripId), result, 'L4');
  keys.push(matchKey(tripId));
  for (const r of requirements) {
    const key = requirementKey(tripId, r.slot_role ?? r.item_id ?? 'unknown');
    if (store.has(key)) store.invalidate(key);
    store.put(key, r, 'L4');
    keys.push(key);
  }

  console.log(
    `  [L4] wardrobe ${wardrobe.length} items, profile ${profile.length} entries, ` +
      `${gaps.length} gaps (all hardcoded)`,
  );
  return { stage: 'L4', stubbed: true, keysWritten: keys, output: result };
}
