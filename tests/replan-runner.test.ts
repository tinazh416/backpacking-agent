/**
 * What a re-plan actually re-runs, as against what it says it re-ran.
 *
 * These exist because a run was written up as having "re-run L4 and L5 only"
 * when L5 had not run at all and never could: `makeReplanRunner` handled L3 and
 * L4, and the pass recorded the *planned* stage set, which `resume.ts` then
 * printed under the word "re-ran". Nothing in the system compared the two
 * numbers, so the claim went into RUN-NOTES and stood for weeks.
 *
 * So the first property here is that planned and ran are separate values and
 * are allowed to differ.
 */

import { copyFileSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { makeReplanRunner } from '../src/l6/runner.js';
import {
  EFFECT_STAGES_FOR_TEST,
  stagesForTopics,
  withDownstream,
} from '../src/l6/invalidate.js';
import { metaKey, profileKey } from '../src/store/keys.js';
import { TripStore } from '../src/store/store.js';
import type { ProfileEntry } from '../src/types.js';

/**
 * A real committed plan, copied into a temp directory.
 *
 * Hand-building a Trip and an L4Output for this meant adding a field every
 * time renderPlan reached for one -- traveller, work, scopeFlags,
 * laundry_conflicts -- which is a fixture shaped by the error messages rather
 * than by the data. The Mount Baker plan is tracked, complete, and what the
 * viewer actually serves, so recomposing it is the thing under test rather
 * than a model of it.
 */
const TRIP = 'trip-mount-baker';
const SOURCE = join(process.cwd(), 'state', `${TRIP}.json`);

let stateDir: string;

beforeEach(() => {
  stateDir = mkdtempSync(join(tmpdir(), 'replan-'));
  copyFileSync(SOURCE, join(stateDir, `${TRIP}.json`));
});
afterEach(() => {
  rmSync(stateDir, { recursive: true, force: true });
});

function seeded(): { store: TripStore; profile: ProfileEntry[] } {
  const store = new TripStore(TRIP, stateDir);
  return { store, profile: store.get<ProfileEntry[]>(profileKey(TRIP)) ?? [] };
}

describe('a laundry confirmation', () => {
  it('reaches L4 and L5, which is what the table says', () => {
    // The classification is not in question and never was. What a
    // `logistics:laundry` topic reaches is L4 and L5.
    expect(withDownstream(stagesForTopics(['logistics:laundry']))).toEqual(['L4', 'L5']);
  });

  it('recomposes rather than re-converses for L5', async () => {
    // Only L5 here. L4 for real needs an itinerary and a wardrobe, which is
    // tests/sizing and tests/contingency's job; what is under examination is
    // what L5 in a re-plan set actually causes.
    const { store, profile } = seeded();
    const result = await makeReplanRunner(store, TRIP, profile)(['L5']);

    expect(result.ran).toEqual(['L5']);
    // L5 means the plan the traveller looks at, recomposed from current state.
    expect(result.plan).toBeTypeOf('string');
    expect(result.plan!.length).toBeGreaterThan(0);
    expect(result.summary).toContain('plan recomposed');
    // And it says plainly that the conversation is not replayed, because the
    // model would otherwise reasonably assume it was.
    expect(result.summary).toContain('not replayed');
  });

  it('tells the model nothing about append-only research', async () => {
    // The misdirected message. One explanation covered every not-run stage and
    // said research is append-only -- true of L2, which `ReplanStage` cannot
    // even contain, so the only stage it ever reached was L5, where it was
    // false. It is an instruction the model reads and acts on.
    const { store, profile } = seeded();
    const result = await makeReplanRunner(store, TRIP, profile)(['L5']);
    expect(result.summary).not.toContain('append-only');
    expect(result.summary).not.toContain('npm run resume');
  });
});

describe('planned and ran are different values', () => {
  it('reports L5 as not run when there is no plan to recompose', async () => {
    // L4 has produced nothing, so there is nothing for L5 to recompose. The
    // honest answer is that it did not run, with the reason.
    const bare = mkdtempSync(join(tmpdir(), 'replan-bare-'));
    const store = new TripStore('bare-trip', bare);
    store.put(metaKey('bare-trip'), { trip_id: 'bare-trip', name: 'A trip' }, 'L1');
    store.flush();

    const result = await makeReplanRunner(store, 'bare-trip', [])(['L5']);
    rmSync(bare, { recursive: true, force: true });
    expect(result.ran).toEqual([]);
    expect(result.plan).toBeUndefined();
    expect(result.summary).toContain('no MATCH in state');
  });

  it('never claims a stage ran that did not', async () => {
    const { store, profile } = seeded();
    const result = await makeReplanRunner(store, TRIP, profile)(['L5']);
    // The property that was missing: `ran` is its own value, and only ever a
    // subset of what was asked for.
    for (const stage of result.ran) {
      expect(['L5'], `${stage} ran without being planned`).toContain(stage);
    }
    expect(result.ran.length).toBeLessThanOrEqual(1);
  });
});

describe('the reach table and the runner agree', () => {
  it('names only stages the runner can act on', () => {
    // The three-way mismatch this file closes: EFFECT_STAGES named L3, L4 and
    // L5; the runner handled L3 and L4; CLAUDE.md said L3, L4 and L5. All
    // three now mean the same thing, with L5 meaning recomposition.
    const named = new Set(Object.values(EFFECT_STAGES_FOR_TEST).flat());
    expect([...named].sort()).toEqual(['L3', 'L4', 'L5']);
  });
});

describe('ran is measured, not declared', () => {
  /**
   * A stage made to throw. L4 reads the itinerary out of trip state, so a store
   * with a profile and no legs is a stage that fails for a real reason rather
   * than an injected one -- no test seam, and the failure is the kind a
   * corrupted or half-invalidated trip would actually produce.
   */
  function storeWhereL4Fails(): TripStore {
    const dir = mkdtempSync(join(tmpdir(), 'replan-broken-'));
    const store = new TripStore('broken-trip', dir);
    store.put(profileKey('broken-trip'), [], 'L3');
    store.flush();
    return store;
  }

  it('leaves a stage that threw out of ran, and does not take the pass down', async () => {
    const store = storeWhereL4Fails();
    const result = await makeReplanRunner(store, 'broken-trip', [])(['L4', 'L5']);

    // The property. L4 was planned, L4 threw, L4 is not in ran.
    expect(result.ran).not.toContain('L4');
    // And the pass reported rather than exploding, so the model learns why.
    expect(result.summary).toContain('FAILED -- L4');
  });

  it('tells the model what state is missing, since the keys were already dropped', async () => {
    const store = storeWhereL4Fails();
    const result = await makeReplanRunner(store, 'broken-trip', [])(['L4']);
    // applyInvalidation runs before the runner, so a stage that fails leaves a
    // hole. Saying nothing means the model believes a plan exists.
    expect(result.summary).toContain('now missing them');
  });

  it('does not run what depended on the stage that failed', async () => {
    const store = storeWhereL4Fails();
    const result = await makeReplanRunner(store, 'broken-trip', [])(['L4', 'L5']);

    // L5 recomposes the plan from MATCH. L4 failed, so MATCH is whatever was
    // left behind -- recomposing from it would present stale numbers as
    // current, which is the failure this whole thread is about.
    expect(result.ran).not.toContain('L5');
    expect(result.plan).toBeUndefined();
    expect(result.summary).toContain('something it depends on did not run');
  });

  it('still records the stages that did run alongside the one that did not', async () => {
    // L5 alone succeeds on a real plan, so `ran` is not simply empty whenever
    // anything goes wrong.
    const { store, profile } = seeded();
    const good = await makeReplanRunner(store, TRIP, profile)(['L5']);
    expect(good.ran).toEqual(['L5']);

    const bad = await makeReplanRunner(storeWhereL4Fails(), 'broken-trip', [])(['L4', 'L5']);
    expect(bad.ran).toEqual([]);
  });

  it('has one place that appends to ran', () => {
    // The structural claim, checked rather than left to a comment. Three `if`
    // blocks each with their own push is a hand-maintained list that drifts
    // the moment a stage is added -- the original bug one layer down.
    //
    // Completeness of the handler table is NOT checked here: it is
    // `Record<ReplanStage, Handler>`, so adding a stage fails to compile until
    // it is handled, and a source regex over that would be a weaker second
    // check of something the compiler already guarantees.
    const source = readFileSync(join(process.cwd(), 'src', 'l6', 'runner.ts'), 'utf8');
    const pushes = source.match(/ran\.push\(/g) ?? [];
    expect(pushes).toHaveLength(1);
  });

});
