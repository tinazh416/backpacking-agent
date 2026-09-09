/**
 * What a re-plan is allowed to throw away.
 *
 * Pure functions. The model decides *which* stages a correction invalidated --
 * that is the judgment L6 exists for. What it may not decide is whether a key
 * can be discarded at all, because those rules are the store's lifecycle and a
 * wrong answer there loses an itinerary or a decision the person made.
 *
 * Spec section 8a states the rules; this file is them.
 */

import { classify } from '../store/keys.js';
import type { TripStore } from '../store/store.js';

export const STAGES = ['L2.0', 'L2.1', 'L3', 'L4', 'L5'] as const;
export type ReplanStage = (typeof STAGES)[number];

/**
 * L1 is deliberately absent. A change to the itinerary itself is a new trip,
 * not a re-plan, and META/LEG/DAY are write-once.
 */
export function isReplannable(stage: string): stage is ReplanStage {
  return (STAGES as readonly string[]).includes(stage);
}

/** Stages that must re-run if the named one does. Downstream, in order. */
const DOWNSTREAM: Record<ReplanStage, ReplanStage[]> = {
  'L2.0': ['L3', 'L4', 'L5'],
  'L2.1': ['L3', 'L4', 'L5'],
  L3: ['L4', 'L5'],
  L4: ['L5'],
  L5: [],
};

/**
 * Re-running a stage without re-running what depends on it leaves the plan
 * internally inconsistent, which is worse than not re-running at all: the
 * numbers would be from one profile and the profile from another.
 */
export function withDownstream(stages: ReplanStage[]): ReplanStage[] {
  const set = new Set<ReplanStage>();
  for (const s of stages) {
    set.add(s);
    for (const d of DOWNSTREAM[s]) set.add(d);
  }
  return STAGES.filter((s) => set.has(s));
}

export interface InvalidationPlan {
  stages: ReplanStage[];
  /** Keys that will actually be dropped. */
  toDrop: string[];
  /** Keys asked for that must not be dropped, with the reason. */
  refused: { key: string; reason: string }[];
}

/**
 * Work out what would happen, without doing it. The refusals are as useful as
 * the drops: they are what gets handed back to the model as a repair
 * instruction when it asks for something it may not have.
 */
export function planInvalidation(
  store: TripStore,
  requestedStages: string[],
  requestedKeys: string[],
): InvalidationPlan {
  const stages = withDownstream(requestedStages.filter(isReplannable));
  const toDrop: string[] = [];
  const refused: { key: string; reason: string }[] = [];

  for (const key of requestedKeys) {
    let lifecycle: ReturnType<typeof classify>;
    try {
      lifecycle = classify(key);
    } catch {
      refused.push({ key, reason: 'not a trip-state key' });
      continue;
    }
    switch (lifecycle) {
      case 'write-once':
        refused.push({
          key,
          reason:
            'write-once. A change to the itinerary itself is a new trip, not a re-plan. Say so rather than mutating it.',
        });
        break;
      case 'append-only':
        refused.push({
          key,
          reason:
            'append-only. Re-running research adds a record under a new as_of; the prior finding stays readable.',
        });
        break;
      case 'human-authored':
        refused.push({
          key,
          reason:
            'human-authored. Decisions and questions survive every re-plan; a decision is not re-litigated and a declined question is not re-asked.',
        });
        break;
      case 'regenerable':
        if (store.has(key)) toDrop.push(key);
        break;
    }
  }

  // Anything the chosen stages regenerate anyway.
  for (const key of store.keys()) {
    if (classify(key) !== 'regenerable') continue;
    if (toDrop.includes(key)) continue;
    const regeneratedBy =
      key.endsWith('#PROFILE') ? 'L3' : key.includes('#REQUIREMENT#') || key.endsWith('#MATCH') ? 'L4' : undefined;
    if (regeneratedBy && stages.includes(regeneratedBy as ReplanStage)) toDrop.push(key);
  }

  return { stages, toDrop, refused };
}

export function applyInvalidation(store: TripStore, plan: InvalidationPlan): number {
  for (const key of plan.toDrop) store.invalidate(key);
  return plan.toDrop.length;
}
