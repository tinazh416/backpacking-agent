/**
 * Decisions replay into L4, and that only works because every effect reaches L4.
 *
 * NOTHING CALLS `effectsForDecisionTarget` TODAY. That is the point of this
 * file. The spec's `resolves` table gives every target a "Reaches" column —
 * `leg_field` reaches quantities, the other three reach sourcing — and no code
 * computes it. A decision does not trigger its own re-plan; it is replayed
 * whenever L4 runs, by `src/l4/decisions.ts`.
 *
 * So the spec's column is true by accident. Every effect in EFFECT_STAGES
 * happens to include L4, so whatever topic the model names, L4 re-runs and the
 * decisions get replayed. That is a property of the current table, not a
 * guarantee of the design.
 *
 * Add one effect that stops at L3 — a change to what a day *means* that does
 * not touch the arithmetic, say — and decisions silently stop applying on any
 * re-plan driven by it. Nothing throws. The traveller's "I'd rather rent the
 * shell" is acknowledged, recorded, and has no effect on the numbers, which is
 * the exact failure the `resolves` rule exists to prevent.
 *
 * This test is what makes the spec's column true rather than lucky. If it
 * fails, either wire `effectsForDecisionTarget` into the plan so a decision
 * carries its own reach, or keep L4 in every effect — but do not just update
 * the expectation.
 *
 * A rule added after the feature it governs is a rule that was broken once.
 */

import { describe, expect, it } from 'vitest';
import {
  FINDING_EFFECTS,
  effectsForDecisionTarget,
  stagesForEffects,
  stagesForTopics,
} from '../src/l6/invalidate.js';

describe('every effect reaches L4', () => {
  it('EVERY EFFECT INCLUDES L4, BECAUSE DECISION REPLAY DEPENDS ON IT', () => {
    // The tripwire. Decisions are replayed by L4 and by nothing else, so an
    // effect that does not reach L4 is an effect during which the traveller's
    // recorded choices quietly stop being applied.
    for (const effect of FINDING_EFFECTS) {
      expect(stagesForEffects([effect]), `effect "${effect}" must reach L4`).toContain('L4');
    }
  });

  it('holds for every topic a finding can carry, including unclassified ones', () => {
    // An unknown topic reaches everything, so it reaches L4 too — but assert
    // it rather than assume, since "reaches everything" is itself a default
    // someone could narrow.
    const topics = [
      'conditions:temperature',
      'logistics:laundry',
      'logistics:inclusions',
      'logistics:rental',
      'logistics:accommodation',
      'something:nobody:classified',
    ];
    for (const topic of topics) {
      expect(stagesForTopics([topic]), `topic "${topic}" must reach L4`).toContain('L4');
    }
  });
});

describe('effectsForDecisionTarget', () => {
  it('still describes a reach that includes L4 for every target', () => {
    // Unused in src/ today. Kept because it is the encoded form of the spec's
    // "Reaches" column, and the day a decision needs to carry its own reach,
    // this is the function that does it. Deleting it would delete the design.
    for (const target of ['leg_field', 'gap_disposition', 'slot_assignment', 'inventory_update']) {
      expect(stagesForEffects(effectsForDecisionTarget(target)), target).toContain('L4');
    }
  });

  it('is conservative about a target nobody classified', () => {
    expect(effectsForDecisionTarget('something_new')).toHaveLength(FINDING_EFFECTS.length);
  });
});
