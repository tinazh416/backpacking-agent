/**
 * What a re-plan is allowed to throw away, and what a change actually reaches.
 *
 * Pure functions. The model decides *what changed* -- that is the judgment L6
 * exists for. What it does not decide is which stages a given change reaches,
 * or whether a key may be discarded at all: those are the dependency graph and
 * the store's lifecycle, and a wrong answer loses an itinerary or a decision.
 *
 * Spec section 8a states the rules; this file is them.
 */

import { classify } from '../store/keys.js';
import type { TripStore } from '../store/store.js';

/**
 * Only these can be re-run. L1 is absent because an itinerary change is a new
 * trip, and L2 is absent because re-running research means appending records
 * under a new `as_of` -- a refresh, which is `npm run resume`, not something a
 * re-plan does silently.
 */
export const STAGES = ['L3', 'L4', 'L5'] as const;
// L5 is in the set and means recomposition. See EFFECT_STAGES below for why
// that is a real reach rather than a label kept for tidiness.
export type ReplanStage = (typeof STAGES)[number];

export function isReplannable(stage: string): stage is ReplanStage {
  return (STAGES as readonly string[]).includes(stage);
}

/**
 * What a change reaches. This is the distinction that used to be missing: an
 * L2.1 finding was treated as one thing, so a confirmed washing machine forced
 * the whole profile to regenerate. Laundry changes how many; inclusions change
 * whether the day needs it at all. Those are different blast radii and the
 * finding knows which it is.
 */
export const FINDING_EFFECTS = ['demand', 'netting', 'quantities', 'sourcing'] as const;
export type FindingEffect = (typeof FINDING_EFFECTS)[number];

export const EFFECT_NOTES: Record<FindingEffect, string> = {
  demand: 'what a day requires changed, so the profile has to be regenerated',
  netting: 'what a leg supplies changed, so the profile has to subtract a different set',
  quantities: 'how many to carry changed, never whether the day needs it -- arithmetic only',
  sourcing: 'where or whether to buy or rent changed -- dispositions only, arithmetic only',
};

/**
 * `L5` here means **the plan the traveller is looking at**, not the
 * conversation. The runner recomposes it with `renderPlan`; it does not re-ask
 * anything, because L6 is invoked with L5's answers and an answer given inside
 * a pass could not reach the pass that is running.
 *
 * Every effect reaches it, and that is not padding: any change to the
 * arithmetic changes the numbers on the page, and a page showing figures the
 * traveller's own correction has just superseded is the failure this whole
 * loop exists to prevent.
 */
const EFFECT_STAGES: Record<FindingEffect, ReplanStage[]> = {
  demand: ['L3', 'L4', 'L5'],
  netting: ['L3', 'L4', 'L5'],
  quantities: ['L4', 'L5'],
  sourcing: ['L4', 'L5'],
};

/** For the test that holds this table and the runner to the same set. */
export const EFFECT_STAGES_FOR_TEST = EFFECT_STAGES;

/**
 * Topic prefix to effect. Longest match wins, and an unrecognised topic is
 * conservative: it reaches everything, because a change nobody classified is
 * not a change nobody has to act on.
 */
const TOPIC_EFFECTS: { prefix: string; effects: FindingEffect[] }[] = [
  // L2.0. Conditions are demand facts: they change what the day asks for.
  { prefix: 'conditions', effects: ['demand'] },
  // L2.1. Supply facts, and they do not all reach the same place.
  { prefix: 'logistics:laundry', effects: ['quantities'] },
  { prefix: 'logistics:inclusions', effects: ['netting'] },
  { prefix: 'logistics:supplied', effects: ['netting'] },
  { prefix: 'logistics:equipment', effects: ['netting'] },
  { prefix: 'logistics:rental', effects: ['sourcing'] },
  { prefix: 'logistics:retail', effects: ['sourcing'] },
  { prefix: 'logistics:storage', effects: ['sourcing'] },
  // A desk and call-grade wifi are requirements of the room, so they change
  // what the day needs rather than how much of it.
  { prefix: 'logistics:accommodation', effects: ['demand'] },
  { prefix: 'logistics:work', effects: ['demand'] },
];

export function effectsForTopic(topic: string): FindingEffect[] {
  const key = topic.toLowerCase();
  let best: { prefix: string; effects: FindingEffect[] } | undefined;
  for (const row of TOPIC_EFFECTS) {
    if (key.startsWith(row.prefix) && (!best || row.prefix.length > best.prefix.length)) {
      best = row;
    }
  }
  // Unknown topic: assume the worst rather than quietly reaching less far.
  return best ? best.effects : [...FINDING_EFFECTS];
}

/**
 * A decision's resolves block, in the same terms. A decision reaches exactly as
 * far as the thing it settles: a leg fact changes how many, a disposition or an
 * assignment changes only what L4 concludes about sourcing and the join.
 */
export function effectsForDecisionTarget(target: string): FindingEffect[] {
  switch (target) {
    case 'leg_field':
      return ['quantities'];
    case 'gap_disposition':
    case 'slot_assignment':
    // Acquiring something changes what you own, never what the day demands, so
    // it stops at the arithmetic and never reaches the profile.
    case 'inventory_update':
      return ['sourcing'];
    default:
      return [...FINDING_EFFECTS];
  }
}

export function stagesForEffects(effects: FindingEffect[]): ReplanStage[] {
  const set = new Set<ReplanStage>();
  for (const e of effects) for (const s of EFFECT_STAGES[e] ?? []) set.add(s);
  return STAGES.filter((s) => set.has(s));
}

export function stagesForTopics(topics: string[]): ReplanStage[] {
  return stagesForEffects(topics.flatMap(effectsForTopic));
}

/** Stages that must re-run if the named one does. Downstream, in order. */
const DOWNSTREAM: Record<ReplanStage, ReplanStage[]> = {
  L3: ['L4', 'L5'],
  L4: ['L5'],
  L5: [],
};

/**
 * Re-running a stage without re-running what depends on it leaves the plan
 * internally inconsistent: the numbers from one profile and the profile from
 * another.
 */
/** What depends on a stage, for a caller that must skip them when it fails. */
export function downstreamOf(stage: ReplanStage): ReplanStage[] {
  return DOWNSTREAM[stage];
}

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
  /** How each named topic was classified, for the record. */
  effects: { topic: string; effects: FindingEffect[] }[];
}

/**
 * Work out what would happen, without doing it. The refusals are as useful as
 * the drops: they are what gets handed back as a repair instruction.
 */
export function planInvalidation(
  store: TripStore,
  /**
   * Stages to force on top of whatever the topics imply. **No production path
   * supplies this.** It is here so the tests can exercise stage selection and
   * the key-lifecycle refusals independently of classification, which is the
   * only way to test either half on its own.
   *
   * It was once on the `replan` tool, where the model could pass it. That made
   * the reach something the model could choose, which is exactly what
   * FINDING_EFFECTS exists to stop -- and the union below means it could only
   * ever widen, so the failure mode was a profile regenerating for nothing.
   * If you are about to wire this to a caller, that caller is choosing reach
   * by hand; name the topic instead.
   */
  requestedStages: string[],
  requestedKeys: string[],
  changedTopics: string[] = [],
): InvalidationPlan {
  const effects = changedTopics.map((topic) => ({ topic, effects: effectsForTopic(topic) }));
  const fromTopics = stagesForTopics(changedTopics);
  const explicit = requestedStages.filter(isReplannable);
  const stages = withDownstream([...new Set([...fromTopics, ...explicit])]);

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
          reason: key.includes('#TELEMETRY#')
            ? // Not a planning input, but not disposable either. The record of
              // what ran is the only evidence of why the plan looks as it does,
              // and a re-plan that erased it would make two runs incomparable.
              'append-only run history. Dropping it changes nothing in the plan and destroys the record of what produced it.'
            : 'append-only. Re-running research adds a record under a new as_of; the prior finding stays readable.',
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
      case 'run-status':
        refused.push({
          key,
          reason:
            'run bookkeeping, not a planning input. No stage regenerates it and dropping it changes nothing in the plan.',
        });
        break;
    }
  }

  // Anything the chosen stages regenerate anyway.
  for (const key of store.keys()) {
    if (classify(key) !== 'regenerable') continue;
    if (toDrop.includes(key)) continue;
    const regeneratedBy = key.endsWith('#PROFILE')
      ? 'L3'
      : key.includes('#REQUIREMENT#') || key.endsWith('#MATCH')
        ? 'L4'
        : undefined;
    if (regeneratedBy && stages.includes(regeneratedBy as ReplanStage)) toDrop.push(key);
  }

  return { stages, toDrop, refused, effects };
}

export function applyInvalidation(store: TripStore, plan: InvalidationPlan): number {
  for (const key of plan.toDrop) store.invalidate(key);
  return plan.toDrop.length;
}
