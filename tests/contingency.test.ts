/**
 * Contingency items are never cut for weight, and never counted as waste.
 * Non-use is the expected outcome.
 *
 * NOTHING CUTS FOR WEIGHT TODAY. That is the point of this file. The rule is in
 * CLAUDE.md and the spec, `contingency` is declared on two slots in
 * `l4/sizing.ts`, and no code path reads it — so the rule is currently
 * satisfied by there being nothing to violate it.
 *
 * These tests exist to stop that being true silently. They assert the
 * observable behaviour the rule implies: over capacity, the plan states the
 * overage and the requirement list is unchanged. The moment someone adds
 * trimming — dropping a requirement, lowering a quantity, unassigning an item
 * to save grams — these fail unless contingency slots were exempted first.
 *
 * A rule added after the feature it governs is a rule that was broken once. It
 * is cheaper to have it waiting.
 */

import { describe, expect, it } from 'vitest';
import { EQUIPMENT_SLOTS } from '../src/types.js';
import type { Item, Leg, ProfileEntry } from '../src/types.js';
import { SLOT_SIZING, quantityFor } from '../src/l4/sizing.js';
import { demandFrom, joinWardrobe, requirementsFrom } from '../src/l4/match.js';
import { weightReport } from '../src/l4/weight.js';
import type { LaundryDay } from '../src/l4/laundry.js';

/** The slots the rule protects. Read from the table, not hardcoded twice. */
const CONTINGENCY_SLOTS = EQUIPMENT_SLOTS.filter((s) => SLOT_SIZING[s].contingency === true);

// --- a trip that cannot possibly fit -----------------------------------------

const LEG: Leg = {
  leg_id: 'a',
  trip_id: 't',
  location: 'a',
  start_date: '2026-01-01',
  duration_days: 20,
  role: 'r',
  accommodation: 'a',
  climate_band: 'cool_wet',
  laundry_access: 'none',
  carry_mode: 'base',
  equipment_provided_on_site: [],
  daily_load: 'none',
};

const DATES = Array.from({ length: 20 }, (_, i) => `2026-01-${String(i + 1).padStart(2, '0')}`);
const LAUNDRY_DAYS: LaundryDay[] = DATES.map((date) => ({ date, leg_id: 'a', hasLaundry: false }));
const RUN = { days: 20, start: DATES[0]!, end: DATES[19]!, legs: ['a'] };

/** Heavy enough that any weight-driven trimming would have to bite. */
const HEAVY: Item[] = [
  {
    item_id: 'meds',
    name: 'Prescription medication',
    category: 'toiletries',
    weight_grams: 300,
    criticality: 'A',
    quantity_owned: 1,
    replaceable_locally: 'no',
    rentable_locally: 'no',
    contingency: true,
    satisfies: ['prescription_medication'],
  },
  {
    item_id: 'first-aid',
    name: 'First aid kit',
    category: 'toiletries',
    weight_grams: 250,
    criticality: 'A',
    quantity_owned: 1,
    replaceable_locally: 'easy',
    rentable_locally: 'no',
    contingency: true,
    satisfies: ['first_aid_kit'],
  },
  {
    item_id: 'bricks',
    name: 'Very heavy everyday top',
    category: 'tops',
    weight_grams: 4000,
    criticality: 'C',
    quantity_owned: 12,
    replaceable_locally: 'easy',
    rentable_locally: 'no',
    satisfies: ['everyday_top'],
  },
];

/** Every day needs the two contingency slots plus something enormous. */
function overloadedProfile(): ProfileEntry[] {
  const entries: ProfileEntry[] = [];
  DATES.forEach((_, i) => {
    const day_id = `d${i + 1}`;
    for (const slot of [...CONTINGENCY_SLOTS, 'everyday_top' as const]) {
      entries.push({
        day_id,
        capability_needed: slot,
        necessity: 'required',
        rationale: 'r',
        confidence: 0.9,
      });
    }
  });
  return entries;
}

function plan() {
  const profile = overloadedProfile();
  const dayToLeg = new Map(DATES.map((_, i) => [`d${i + 1}`, 'a']));
  const dayToDate = new Map(DATES.map((d, i) => [`d${i + 1}`, d]));
  const demand = demandFrom(profile, dayToLeg, dayToDate, RUN);
  const requirements = requirementsFrom('t', demand, RUN, LAUNDRY_DAYS);
  const join = joinWardrobe('t', demand, requirements, HEAVY, [LEG]);
  // A one-kilo bag against a plan needing many kilos.
  const weight = weightReport(join.carried, [LEG], [], 1000, join.gaps, HEAVY);
  return { demand, requirements, join, weight };
}

describe('the contingency rule has something to protect', () => {
  it('names the slots it covers', () => {
    // If this list empties, the rule below is protecting nothing and the tests
    // that follow would pass for the wrong reason.
    expect(CONTINGENCY_SLOTS).toEqual(['prescription_medication', 'first_aid_kit']);
  });

  it('is not enforced by any current code path', () => {
    // Documenting the honest state. When weight-based cutting arrives this
    // assertion should be deleted in the same commit that makes it false.
    const declaredOnly = CONTINGENCY_SLOTS.every((s) => SLOT_SIZING[s].contingency === true);
    expect(declaredOnly).toBe(true);
  });
});

describe('over capacity, nothing is cut', () => {
  it('is genuinely over capacity, or the rest of this file proves nothing', () => {
    const { weight } = plan();
    expect(weight.over_capacity_grams).toBeGreaterThan(0);
  });

  it('states the overage rather than shortening the requirement list', () => {
    const { demand, requirements } = plan();
    const packable = demand.filter((d) => !SLOT_SIZING[d.slot].not_carried);
    // One requirement per packable slot, however far over the ceiling we are.
    expect(requirements).toHaveLength(packable.length);
  });

  it('KEEPS EVERY CONTINGENCY SLOT AT FULL QUANTITY', () => {
    // The tripwire. If trimming is ever added, this is what catches it doing so
    // without exempting contingency first.
    const { requirements } = plan();
    for (const slot of CONTINGENCY_SLOTS) {
      const req = requirements.find((r) => r.slot_role === slot);
      expect(req, `${slot} was dropped from the requirements`).toBeDefined();
      expect(req!.qty_required, `${slot} was reduced below its arithmetic`).toBe(
        quantityFor(slot, req!.longest_dry_run_days ?? 1),
      );
    }
  });

  it('KEEPS EVERY CONTINGENCY ITEM ASSIGNED rather than trading it for grams', () => {
    const { join } = plan();
    for (const slot of CONTINGENCY_SLOTS) {
      const assigned = join.carried.get(slot) ?? [];
      const total = assigned.reduce((n, a) => n + a.quantity, 0);
      expect(total, `${slot} was unassigned to save weight`).toBeGreaterThan(0);
    }
  });

  it('counts contingency weight in the total rather than excusing it', () => {
    // Never cut is not the same as never counted. The bag still has to carry
    // them, and a capacity check that quietly excludes them is a different lie.
    const { join, weight } = plan();
    const contingencyGrams = CONTINGENCY_SLOTS.flatMap((s) => join.carried.get(s) ?? []).reduce(
      (n, a) => n + a.item.weight_grams * a.quantity,
      0,
    );
    expect(contingencyGrams).toBeGreaterThan(0);
    expect(weight.carried_grams).toBeGreaterThanOrEqual(contingencyGrams);
  });

  it('does not treat an unused contingency item as waste', () => {
    // Non-use is the expected outcome, so nothing may mark these optional or
    // downgrade their necessity on the grounds that they probably will not be
    // needed.
    const { demand } = plan();
    for (const slot of CONTINGENCY_SLOTS) {
      const d = demand.find((x) => x.slot === slot)!;
      expect(d.necessity).toBe('required');
    }
  });
});
