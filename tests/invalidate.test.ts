/**
 * What a re-plan may and may not throw away.
 *
 * L6's judgment is which stages a correction invalidated. These are the rules
 * that are NOT its judgment: dropping an itinerary or a decision the traveller
 * made is not a re-plan, it is data loss, so the store's lifecycle is enforced
 * in code and the refusal is what the model gets back.
 */

import { describe, expect, it } from 'vitest';
import { TripStore } from '../src/store/store.js';
import {
  applyInvalidation,
  effectsForTopic,
  isReplannable,
  planInvalidation,
  stagesForTopics,
  withDownstream,
} from '../src/l6/invalidate.js';
import { dispositionOverrideFor } from '../src/l4/decisions.js';
import {
  dayKey,
  decisionKey,
  legKey,
  matchKey,
  metaKey,
  profileKey,
  questionKey,
  requirementKey,
  researchKey,
} from '../src/store/keys.js';

const T = 'trip';

function seeded(): TripStore {
  // A store that never touches disk: the file only appears on flush().
  const store = new TripStore(T, 'state-test-never-written');
  store.put(metaKey(T), { trip_id: T }, 'L1');
  store.put(legKey(T, 'a'), { leg_id: 'a' }, 'L1');
  store.put(dayKey(T, 'a', 'd1'), { day_id: 'd1' }, 'L1');
  store.put(researchKey(T, 'a', 'logistics', '2026-09-09'), { findings: [] }, 'L2');
  store.put(profileKey(T), [{ day_id: 'd1' }], 'L3');
  store.put(matchKey(T), { gaps: [] }, 'L4');
  store.put(requirementKey(T, 'underwear'), { qty_required: 5 }, 'L4');
  store.put(decisionKey(T, 'rent-shell'), { choice: 'rent' }, 'L5');
  store.put(questionKey(T, 'ucpa-helmet'), { status: 'declined' }, 'L5');
  return store;
}

describe('isReplannable', () => {
  it('excludes L1, because an itinerary change is a new trip', () => {
    expect(isReplannable('L1')).toBe(false);
    expect(isReplannable('L3')).toBe(true);
  });

  it('excludes the research branches, because re-running them is a refresh', () => {
    // Appending findings under a new as_of is "npm run resume", not something a
    // re-plan does silently. L6 names what changed; it does not re-research.
    expect(isReplannable('L2.0')).toBe(false);
    expect(isReplannable('L2.1')).toBe(false);
  });
});

describe('effectsForTopic', () => {
  it('treats a laundry finding as quantities only', () => {
    // The defect this file exists for. A confirmed washing machine changes how
    // many of a thing to carry; it never changes whether the day needs it.
    expect(effectsForTopic('logistics:laundry')).toEqual(['quantities']);
  });

  it('treats a supplied-equipment finding as netting', () => {
    // What the leg hands you changes what the profile must subtract, so the
    // profile has to be regenerated. Same branch as laundry, different reach.
    expect(effectsForTopic('logistics:inclusions')).toEqual(['netting']);
    expect(effectsForTopic('logistics:supplied')).toEqual(['netting']);
  });

  it('treats conditions as demand', () => {
    expect(effectsForTopic('conditions:temperature')).toEqual(['demand']);
    expect(effectsForTopic('conditions:uv')).toEqual(['demand']);
  });

  it('treats rental and retail as sourcing only', () => {
    expect(effectsForTopic('logistics:rental')).toEqual(['sourcing']);
    expect(effectsForTopic('logistics:retail')).toEqual(['sourcing']);
  });

  it('is case-insensitive and matches on the longest prefix', () => {
    expect(effectsForTopic('Logistics:Laundry:Chamonix')).toEqual(['quantities']);
  });

  it('is conservative about a topic nobody classified', () => {
    // An unknown topic reaches everything. A change nobody categorised is not a
    // change nobody has to act on.
    expect(effectsForTopic('logistics:something-new')).toHaveLength(4);
  });
});

describe('stagesForTopics', () => {
  it('LAUNDRY REACHES L4, NOT L3', () => {
    // The whole point. Before this, an L2.1 finding of any kind forced L3, and
    // the profile regenerated for $3.17 while L6 was reasoning, correctly, that
    // it should not.
    expect(stagesForTopics(['logistics:laundry'])).toEqual(['L4', 'L5']);
  });

  it('SUPPLIED EQUIPMENT REACHES L3', () => {
    expect(stagesForTopics(['logistics:inclusions'])).toEqual(['L3', 'L4', 'L5']);
  });

  it('takes the widest reach when both kinds changed', () => {
    expect(stagesForTopics(['logistics:laundry', 'logistics:inclusions'])).toEqual([
      'L3',
      'L4',
      'L5',
    ]);
  });

  it('reaches nothing when no topic is named', () => {
    expect(stagesForTopics([])).toEqual([]);
  });
});

describe('withDownstream', () => {
  it('adds everything that depends on the chosen stage', () => {
    // Re-running L3 without L4 leaves quantities computed from a profile that
    // no longer exists, which is worse than not re-running at all.
    expect(withDownstream(['L3'])).toEqual(['L3', 'L4', 'L5']);
  });

  it('leaves a leaf stage alone', () => {
    expect(withDownstream(['L5'])).toEqual(['L5']);
  });

  it('deduplicates and keeps pipeline order', () => {
    expect(withDownstream(['L4', 'L3'])).toEqual(['L3', 'L4', 'L5']);
  });
});

describe('planInvalidation', () => {
  it('refuses a write-once key and says why', () => {
    const plan = planInvalidation(seeded(), ['L4'], [legKey(T, 'a')]);
    expect(plan.toDrop).not.toContain(legKey(T, 'a'));
    expect(plan.refused[0].reason).toContain('new trip');
  });

  it('refuses META and DAY keys too', () => {
    const plan = planInvalidation(seeded(), ['L4'], [metaKey(T), dayKey(T, 'a', 'd1')]);
    expect(plan.refused).toHaveLength(2);
    expect(plan.toDrop).not.toContain(metaKey(T));
  });

  it('refuses research, because it is append-only', () => {
    const key = researchKey(T, 'a', 'logistics', '2026-09-09');
    const plan = planInvalidation(seeded(), ['L4'], [key]);
    expect(plan.toDrop).not.toContain(key);
    expect(plan.refused[0].reason).toContain('append-only');
  });

  it('refuses a decision, because it must survive and replay', () => {
    const key = decisionKey(T, 'rent-shell');
    const plan = planInvalidation(seeded(), ['L4'], [key]);
    expect(plan.toDrop).not.toContain(key);
    expect(plan.refused[0].reason).toContain('not re-litigated');
  });

  it('refuses a question, so a declined one is not re-asked', () => {
    const plan = planInvalidation(seeded(), ['L4'], [questionKey(T, 'ucpa-helmet')]);
    expect(plan.refused[0].reason).toContain('not re-asked');
  });

  it('drops the keys the chosen stages regenerate, without being asked', () => {
    const plan = planInvalidation(seeded(), ['L4'], []);
    expect(plan.stages).toEqual(['L4', 'L5']);
    expect(plan.toDrop).toContain(matchKey(T));
    expect(plan.toDrop).toContain(requirementKey(T, 'underwear'));
    // L3 was not chosen, so the profile stands.
    expect(plan.toDrop).not.toContain(profileKey(T));
  });

  it('drops the profile once L3 is in the set', () => {
    const plan = planInvalidation(seeded(), ['L3'], []);
    expect(plan.toDrop).toContain(profileKey(T));
    expect(plan.toDrop).toContain(matchKey(T));
  });

  it('returns no runnable stage when only L1 is asked for', () => {
    expect(planInvalidation(seeded(), ['L1'], []).stages).toEqual([]);
  });

  it('keeps the profile when only laundry changed', () => {
    // End to end through the planner: a laundry topic drops MATCH and the
    // REQUIREMENT keys and leaves PROFILE alone.
    const plan = planInvalidation(seeded(), [], [], ['logistics:laundry']);
    expect(plan.stages).toEqual(['L4', 'L5']);
    expect(plan.toDrop).toContain(matchKey(T));
    expect(plan.toDrop).not.toContain(profileKey(T));
    expect(plan.effects).toEqual([{ topic: 'logistics:laundry', effects: ['quantities'] }]);
  });

  it('drops the profile when supplied equipment changed', () => {
    const plan = planInvalidation(seeded(), [], [], ['logistics:inclusions']);
    expect(plan.stages).toEqual(['L3', 'L4', 'L5']);
    expect(plan.toDrop).toContain(profileKey(T));
  });

  it('still honours an explicitly forced stage alongside the topics', () => {
    const plan = planInvalidation(seeded(), ['L3'], [], ['logistics:laundry']);
    expect(plan.stages).toEqual(['L3', 'L4', 'L5']);
  });

  it('does not list a regenerable key that is not in the store', () => {
    const store = new TripStore('empty', 'state-test-never-written');
    expect(planInvalidation(store, ['L4'], [matchKey('empty')]).toDrop).toEqual([]);
  });
});

describe('a decision surviving a re-plan', () => {
  it('is still there, and still drives the answer, after everything regenerable is dropped', () => {
    // The precedence path end to end: a rent-rather-than-buy decision is
    // human-authored, so a re-plan cannot drop it, and L4 reads it again on the
    // recompute. A decision that survived the store but not the rerun would be
    // no better than prose.
    const store = seeded();
    const key = decisionKey(T, 'rent-shell');
    store.put(
      key,
      {
        decision_id: 'rent-shell',
        subject: 'waterproof shell',
        choice: 'rent it at the resort',
        reasoning: 'needed on one leg, used once',
        decided_at: '2026-09-09T00:00:00Z',
        resolves: {
          target: 'gap_disposition',
          capability_needed: 'waterproof_shell',
          recommendation: 'rent',
        },
      },
      'L5',
    );

    const plan = planInvalidation(store, [], [], ['logistics:laundry', 'logistics:inclusions']);
    applyInvalidation(store, plan);

    // Everything regenerable is gone.
    expect(store.has(profileKey(T))).toBe(false);
    expect(store.has(matchKey(T))).toBe(false);
    // The decision is not, and still says what it said.
    const survived = store.get<{ resolves?: { recommendation?: string } }>(key);
    expect(survived?.resolves?.recommendation).toBe('rent');
    expect(dispositionOverrideFor([survived as never], 'waterproof_shell')?.recommendation).toBe('rent');
  });

  it('refuses to drop a decision even when asked directly', () => {
    const store = seeded();
    const plan = planInvalidation(store, [], [decisionKey(T, 'rent-shell')], ['logistics:laundry']);
    applyInvalidation(store, plan);
    expect(store.has(decisionKey(T, 'rent-shell'))).toBe(true);
    expect(plan.refused[0].reason).toContain('not re-litigated');
  });
});

describe('applyInvalidation', () => {
  it('removes exactly the planned keys and nothing else', () => {
    const store = seeded();
    const before = store.keys().length;
    const plan = planInvalidation(store, ['L4'], []);
    const dropped = applyInvalidation(store, plan);

    expect(dropped).toBe(plan.toDrop.length);
    expect(store.keys().length).toBe(before - dropped);
    // The things that must survive a re-plan, still there.
    expect(store.has(metaKey(T))).toBe(true);
    expect(store.has(decisionKey(T, 'rent-shell'))).toBe(true);
    expect(store.has(questionKey(T, 'ucpa-helmet'))).toBe(true);
    expect(store.has(researchKey(T, 'a', 'logistics', '2026-09-09'))).toBe(true);
    expect(store.has(profileKey(T))).toBe(true);
  });
});
