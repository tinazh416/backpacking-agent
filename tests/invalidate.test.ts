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
  isReplannable,
  planInvalidation,
  withDownstream,
} from '../src/l6/invalidate.js';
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
});

describe('withDownstream', () => {
  it('adds everything that depends on the chosen stage', () => {
    // Re-running L3 without L4 leaves quantities computed from a profile that
    // no longer exists, which is worse than not re-running at all.
    expect(withDownstream(['L3'])).toEqual(['L3', 'L4', 'L5']);
  });

  it('adds the whole chain below a research branch', () => {
    expect(withDownstream(['L2.1'])).toEqual(['L2.1', 'L3', 'L4', 'L5']);
  });

  it('leaves a leaf stage alone', () => {
    expect(withDownstream(['L5'])).toEqual(['L5']);
  });

  it('deduplicates and keeps pipeline order', () => {
    expect(withDownstream(['L4', 'L2.0'])).toEqual(['L2.0', 'L3', 'L4', 'L5']);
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

  it('does not list a regenerable key that is not in the store', () => {
    const store = new TripStore('empty', 'state-test-never-written');
    expect(planInvalidation(store, ['L4'], [matchKey('empty')]).toDrop).toEqual([]);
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
