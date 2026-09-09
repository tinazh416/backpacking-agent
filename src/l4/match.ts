/**
 * The wardrobe join and the sourcing dispositions.
 *
 * Pure functions over records. No model here, ever -- if this file starts
 * wanting one, the attribute vocabulary in `sizing.ts` or the `satisfies` lists
 * in the wardrobe are too loose, and that is what to fix.
 *
 * Every rule below is one CLAUDE.md states as living in code rather than in a
 * prompt, in the order it states them.
 */

import type {
  Decision,
  EquipmentSlot,
  Gap,
  Item,
  Leg,
  LocalAvailability,
  MatchEntry,
  ProfileEntry,
  Recommendation,
  Requirement,
} from '../types.js';
import { SLOT_DEFS } from '../types.js';
import { SLOT_SIZING, quantityFor } from './sizing.js';
import { assignmentOverrideFor, dispositionOverrideFor } from './decisions.js';
import { slotDryRun } from './laundry.js';
import type { DryRun, LaundryDay } from './laundry.js';

export interface SlotDemand {
  slot: EquipmentSlot;
  /** Days anywhere in the trip that require it. */
  totalDays: number;
  /** Days inside the trip-level longest laundry-free run. Reporting only. */
  daysInRun: number;
  /** Every date the slot is needed. Quantity is sized from this and the laundry days. */
  dates: Set<string>;
  legs: string[];
  necessity: 'required' | 'recommended' | 'optional';
  rationale: string;
  confidence: number;
}

/** What the profile actually asks for, collapsed per slot. */
export function demandFrom(
  profile: ProfileEntry[],
  dayToLeg: Map<string, string>,
  dayToDate: Map<string, string>,
  run: DryRun,
): SlotDemand[] {
  const bySlot = new Map<string, SlotDemand>();
  const rank = { required: 3, recommended: 2, optional: 1 } as const;

  for (const e of profile) {
    const date = dayToDate.get(e.day_id);
    const legId = dayToLeg.get(e.day_id);
    const existing = bySlot.get(e.capability_needed);
    const inRun = date !== undefined && run.days > 0 && date >= run.start && date <= run.end;

    if (!existing) {
      bySlot.set(e.capability_needed, {
        slot: e.capability_needed,
        totalDays: 1,
        daysInRun: inRun ? 1 : 0,
        dates: new Set(date ? [date] : []),
        legs: legId ? [legId] : [],
        necessity: e.necessity,
        rationale: e.rationale,
        confidence: e.confidence,
      });
      continue;
    }
    existing.totalDays++;
    if (inRun) existing.daysInRun++;
    if (date) existing.dates.add(date);
    if (legId && !existing.legs.includes(legId)) existing.legs.push(legId);
    // Keep the most demanding necessity and the reasoning that came with it.
    if (rank[e.necessity] > rank[existing.necessity]) {
      existing.necessity = e.necessity;
      existing.rationale = e.rationale;
    }
    existing.confidence = Math.min(existing.confidence, e.confidence);
  }

  return [...bySlot.values()].sort((a, b) => a.slot.localeCompare(b.slot));
}

export function requirementsFrom(
  tripId: string,
  demand: SlotDemand[],
  run: DryRun,
  laundryDays: LaundryDay[] = [],
): Requirement[] {
  return demand.map((d) => {
    const sizing = SLOT_SIZING[d.slot];
    // The slot's own dry run, not the trip's. See slotDryRun.
    const rawRun = laundryDays.length > 0 ? slotDryRun(d.dates, laundryDays) : d.daysInRun;
    // A run of zero means the slot is only ever needed on days that also have
    // laundry -- washable between every use. That is one, not none. Anything the
    // profile asks for at all has a floor of one before the buffer, because a
    // count of zero for something the trip needs is never the right answer.
    const ownRun = d.totalDays > 0 ? Math.max(1, rawRun) : rawRun;
    const qty = quantityFor(d.slot, ownRun);
    const basis =
      sizing.sizing === 'laundry-cycle'
        ? 'laundry-cycle'
        : sizing.sizing === 'per-day'
          ? 'per-day'
          : 'one-per-trip';

    const rationale =
      basis !== 'laundry-cycle'
        ? `Needed on ${d.totalDays} day(s) across ${d.legs.length} leg(s). ${d.rationale}`
        : rawRun === 0
          ? `Needed on ${d.totalDays} day(s), all of which have laundry, so one in use plus one spare.`
          : `Longest stretch needing this with no laundry in between is ${rawRun} day(s), out of ${d.totalDays} across the trip, at ${sizing.wears_between_washes ?? 1} wear(s) each, plus one spare.`;

    return {
      trip_id: tripId,
      slot_role: d.slot,
      qty_required: qty,
      basis,
      ...(basis === 'laundry-cycle' ? { longest_dry_run_days: ownRun } : {}),
      rationale,
      confidence: d.confidence,
    };
  });
}

export interface JoinResult {
  matches: MatchEntry[];
  gaps: Gap[];
  /** Slots that are conditions of the accommodation rather than things to pack. */
  accommodation: { slot: EquipmentSlot; rationale: string; legs: string[] }[];
  /** Slot -> how many of it are actually carried, after matching. */
  carried: Map<EquipmentSlot, { item: Item; quantity: number }[]>;
  escalations: string[];
}

/**
 * Assign owned items to slots. An item earlier in its own `satisfies` list is a
 * better answer for that slot than one that lists it third, which is the whole
 * of the scoring -- deliberately crude, because a score that needs tuning is a
 * judgment call wearing a number.
 */
function score(item: Item, slot: EquipmentSlot): number {
  const index = (item.satisfies ?? []).indexOf(slot);
  if (index < 0) return 0;
  return index === 0 ? 1 : Math.max(0.5, 1 - index * 0.2);
}

const MATCH_THRESHOLD = 0.5;

export function joinWardrobe(
  tripId: string,
  demand: SlotDemand[],
  requirements: Requirement[],
  wardrobe: Item[],
  legs: Leg[],
  decisions: Decision[] = [],
): JoinResult {
  const matches: MatchEntry[] = [];
  const gaps: Gap[] = [];
  const accommodation: JoinResult['accommodation'] = [];
  const carried = new Map<EquipmentSlot, { item: Item; quantity: number }[]>();
  const escalations: string[] = [];
  const qtyBySlot = new Map(requirements.map((r) => [r.slot_role!, r.qty_required]));
  // An item can only be worn once at a time. Track what is already committed so
  // one shirt does not answer three slots at full quantity.
  const committed = new Map<string, number>();

  for (const d of demand) {
    // Not packable, so no join, no gap and no weight -- it goes to the plan as
    // something to confirm with the booking.
    if (SLOT_SIZING[d.slot].not_carried) {
      accommodation.push({ slot: d.slot, rationale: d.rationale, legs: d.legs });
      continue;
    }
    const needed = qtyBySlot.get(d.slot) ?? 0;
    if (needed === 0) continue;

    // The traveller's own call on which of their things answers this, or that
    // none of them does. Outranks the scoring, which is a heuristic over a
    // hand-written `satisfies` list and knows less than they do.
    const assignment = assignmentOverrideFor(decisions, d.slot);

    const candidates =
      assignment === undefined
        ? wardrobe
            .map((item) => ({ item, s: score(item, d.slot) }))
            .filter((c) => c.s >= MATCH_THRESHOLD)
            .sort((a, b) => b.s - a.s)
        : assignment.item_id === null
          ? []
          : wardrobe.filter((i) => i.item_id === assignment.item_id).map((item) => ({ item, s: 1 }));

    let outstanding = needed;
    const assigned: { item: Item; quantity: number }[] = [];

    for (const c of candidates) {
      if (outstanding <= 0) break;
      const free = c.item.quantity_owned - (committed.get(c.item.item_id) ?? 0);
      if (free <= 0) continue;
      const take = Math.min(free, outstanding);
      committed.set(c.item.item_id, (committed.get(c.item.item_id) ?? 0) + take);
      assigned.push({ item: c.item, quantity: take });
      matches.push({
        capability_needed: d.slot,
        item_id: c.item.item_id,
        match_score: c.s,
        rationale: `${c.item.name} covers ${SLOT_DEFS[d.slot].label}; ${take} of ${needed} needed.`,
      });
      outstanding -= take;
    }

    if (assigned.length > 0) carried.set(d.slot, assigned);

    if (outstanding > 0) {
      const owned = assigned[0]?.item;
      gaps.push(
        disposition(tripId, d, outstanding, owned, legs, needed, decisions, assignment?.item_id === null),
      );
      // A-tier escalates before any reduction. Recorded here; L5 raises it.
      if (owned?.criticality === 'A' || d.necessity === 'required') {
        escalations.push(
          `${SLOT_DEFS[d.slot].label}: short ${outstanding} of ${needed}, and the profile marks it ${d.necessity}.`,
        );
      }
    }
  }

  return { matches, gaps, accommodation, carried, escalations };
}

/**
 * Which of the five dispositions. Rule order matters and is the order CLAUDE.md
 * gives: never-replaceable outranks everything, rent-before-buy applies only to
 * a single-leg need, easy-to-replace defaults to en route.
 */
export function disposition(
  tripId: string,
  d: SlotDemand,
  shortfall: number,
  owned: Item | undefined,
  legs: Leg[],
  needed: number,
  decisions: Decision[] = [],
  deliberatelyUnfilled = false,
): Gap {
  // The traveller decided what to do about this. It outranks every rule below,
  // including no-substitute sourcing: that rule encodes what is usually true of
  // buying abroad, and a person talking about their own kit may know better.
  const override = dispositionOverrideFor(decisions, d.slot);
  if (override) {
    return {
      trip_id: tripId,
      capability_needed: d.slot,
      recommendation: override.recommendation,
      reasoning: `Decided by the traveller (${override.decision_id}), overriding the sourcing rules: ${override.reasoning}`,
      ...(override.sourcing_window ? { sourcing_window: override.sourcing_window } : {}),
      shortfall,
      required: needed,
    };
  }

  if (deliberatelyUnfilled) {
    return {
      trip_id: tripId,
      capability_needed: d.slot,
      recommendation: 'accept_risk',
      reasoning: `The traveller decided this slot stays unfilled. Carried as an accepted risk rather than a gap to source, and not cut silently.`,
      shortfall,
      required: needed,
    };
  }

  const slotDef = SLOT_DEFS[d.slot];
  const sizing = SLOT_SIZING[d.slot];
  const replaceable: LocalAvailability = owned?.replaceable_locally ?? sizing.typically_replaceable;
  const rentable: LocalAvailability = owned?.rentable_locally ?? slotDef.typically_rentable;
  const singleLeg = d.legs.length === 1;

  let recommendation: Recommendation;
  let reasoning: string;

  if (replaceable === 'no') {
    recommendation = 'buy_before';
    reasoning = `Not replaceable locally, so this is buy_before regardless of cost or weight. Short ${shortfall} of ${needed}.`;
  } else if (rentable === 'easy' && singleLeg) {
    recommendation = 'rent';
    reasoning = `Needed on one leg only (${d.legs[0]}) and rents easily there, so renting beats buying for a single trip.`;
  } else if (replaceable === 'easy') {
    recommendation = 'buy_en_route';
    reasoning = `Replaceable locally without difficulty, so there is no reason to carry it from home. Short ${shortfall} of ${needed}.`;
  } else {
    recommendation = 'buy_before';
    reasoning = `Hard to replace locally and needed across ${d.legs.length} leg(s), so source it before leaving. Short ${shortfall} of ${needed}.`;
  }

  const gap: Gap = {
    trip_id: tripId,
    capability_needed: d.slot,
    recommendation,
    reasoning,
    shortfall,
    required: needed,
  };

  if (recommendation === 'buy_en_route' || recommendation === 'rent') {
    // Earliest leg at or before the first day it is needed. Not all en-route
    // legs are equal, and L2.1 is meant to say which have real retail; until it
    // does, earliest is the honest answer rather than a guessed one.
    const firstNeeded = d.legs[0];
    const idx = legs.findIndex((l) => l.leg_id === firstNeeded);
    gap.sourcing_window = idx > 0 ? legs[0].leg_id : (firstNeeded ?? legs[0]?.leg_id);
  }

  return gap;
}
