/**
 * Reading decisions, by target.
 *
 * Every accessor narrows the union in one place, so no caller has to know the
 * shape. Pure functions over records, like the rest of L4.
 *
 * The rule that governs all three: **a decision outranks whatever L4 would have
 * worked out**. The traveller phoned the accommodation, or has decided to rent,
 * or knows which of their own jackets they mean. None of that is something the
 * arithmetic can second-guess, and a decision it silently ignores is worse than
 * no decision at all -- the person watched it be acknowledged.
 */

import type { Decision, EquipmentSlot, LaundryAccess, Recommendation } from '../types.js';

/**
 * Decisions written before `target` existed carried `{field, leg_id, value}`
 * and meant `leg_field`. Read them rather than dropping them: they are
 * human-authored, and losing one to a schema change is exactly the data loss
 * the write-once rules exist to prevent.
 */
type LegacyLegField = { field: 'laundry_access'; leg_id: string; value: LaundryAccess };

function asLegField(
  d: Decision,
): { field: 'laundry_access'; leg_id: string; value: LaundryAccess } | undefined {
  const r = d.resolves as (typeof d)['resolves'] | LegacyLegField | undefined;
  if (!r) return undefined;
  if ('target' in r) {
    return r.target === 'leg_field' ? { field: r.field, leg_id: r.leg_id, value: r.value } : undefined;
  }
  // No target: the legacy shape, which only ever meant a leg field.
  return 'field' in r && r.field === 'laundry_access' ? r : undefined;
}

/** Every laundry decision for a leg, in the order they were recorded. */
export function laundryDecisionsFor(decisions: Decision[], legId: string): LaundryAccess[] {
  return decisions
    .map(asLegField)
    .filter((r): r is LegacyLegField => r !== undefined && r.leg_id === legId)
    .map((r) => r.value);
}

export interface DispositionOverride {
  recommendation: Recommendation;
  sourcing_window?: string;
  decision_id: string;
  reasoning: string;
}

/**
 * The traveller's call on what to do about a gap. Beats the disposition rules,
 * including `replaceable_locally: "no"` -- that rule exists because buying
 * abroad usually is not possible, and a person who says otherwise about their
 * own kit knows something the table does not.
 */
export function dispositionOverrideFor(
  decisions: Decision[],
  slot: EquipmentSlot,
): DispositionOverride | undefined {
  // Last one wins: a later decision supersedes an earlier one on the same slot.
  for (let i = decisions.length - 1; i >= 0; i--) {
    const d = decisions[i]!;
    const r = d.resolves;
    if (r && 'target' in r && r.target === 'gap_disposition' && r.capability_needed === slot) {
      return {
        recommendation: r.recommendation,
        sourcing_window: r.sourcing_window,
        decision_id: d.decision_id,
        reasoning: d.reasoning,
      };
    }
  }
  return undefined;
}

export interface AssignmentOverride {
  /** null means the traveller decided the slot stays unfilled. */
  item_id: string | null;
  decision_id: string;
  reasoning: string;
}

/** Which owned item answers a slot, or that none does, by the traveller's choice. */
export function assignmentOverrideFor(
  decisions: Decision[],
  slot: EquipmentSlot,
): AssignmentOverride | undefined {
  for (let i = decisions.length - 1; i >= 0; i--) {
    const d = decisions[i]!;
    const r = d.resolves;
    if (r && 'target' in r && r.target === 'slot_assignment' && r.capability_needed === slot) {
      return { item_id: r.item_id, decision_id: d.decision_id, reasoning: d.reasoning };
    }
  }
  return undefined;
}
