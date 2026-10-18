/**
 * The loop, and the pipeline inside it.
 *
 * L1 -> (L2.0 || L2.1) -> L3 -> L4 -> L5, and then L6 around all of it.
 *
 * State is persisted after each stage, so a later stage never depends on an
 * earlier one having kept anything in memory. That is what makes iteration
 * cheap, and it is what makes the re-plan possible at all: L6 drops keys and
 * re-runs stages against what is on disk.
 */

import { loadAllPrompts } from './prompts.js';
import type { Asker } from './tools/handlers.js';
import { TripStore } from './store/store.js';
import { runL1, TRIP_ID } from './stages/l1.js';
import { strippedSessionVariables } from './stages/env.js';
import { runL2 } from './stages/l2.js';
import { runL3 } from './stages/l3.js';
import { runL4 } from './stages/l4.js';
import { runL5 } from './stages/l5.js';
import type { L5Output } from './stages/l5.js';
import { runL6 } from './stages/l6.js';
import type { L6Output } from './stages/l6.js';
import { makeReplanRunner } from './l6/runner.js';
import { RunRecorder } from './telemetry.js';
import { isLegKey, legsPrefix, profileKey } from './store/keys.js';
import type { ProfileEntry, RunStage, RunTelemetry } from './types.js';
import type { StageLimits } from './stages/limits.js';
import { stoppedBy } from './stages/limits.js';

/**
 * The most a stage can still add once it has started, used as the bound on what
 * an abort leaves unmeasured.
 *
 * Deliberately the same numbers the stages pass to `maxBudgetUsd`, stated here
 * because the caller needs them before the stage runs. They are a ceiling the
 * SDK enforces, not an estimate of a typical cost — the honest claim about an
 * aborted call is "at most this", and over-counting is the only error that
 * leaves a spend cap meaning something.
 */
const L1_CEILING_USD = 4;
const L2_CALL_CEILING_USD = 2;
const L3_CEILING_USD = 6;
const L5_CEILING_USD = 4;
const L6_CEILING_USD = 3;

export interface RunOptions {
  tripText: string;
  tripId?: string;
  stateDir?: string;
  /** L1 elicits three fields it must not default, and L5 needs someone to talk to. */
  asker: Asker;
  /**
   * A store the caller already holds, for a caller that watches the run while
   * it happens. Two stores on one trip would overwrite each other's flushes,
   * so a watcher has to share this one. `stateDir` is ignored when it is given.
   */
  store?: TripStore;
  /** Called as each stage starts. */
  onStage?: (stage: RunStage) => void;
  /** Recorded on the run record, so two runs can be told apart by their input. */
  fixture?: string;
  /**
   * Stops the run. Parking one nobody is answering, abandoning one past its
   * wall-clock cap, shutting the server down -- all the same from in here.
   *
   * It reaches every stage, including the ones L6 re-runs. A stage aborted this
   * way throws StageAborted, which a caller can tell from a failure.
   */
  signal?: AbortSignal;
  /**
   * Everything this run may spend, across every stage and every re-plan pass.
   *
   * Each stage has its own ceiling, which stops one prompt becoming an
   * unbounded run. This is the other direction: it stops one run becoming an
   * unbounded month. It is needed because the per-stage ceilings do not add up
   * to anything usable -- L6 re-runs L3 and L5 up to MAX_PASSES times, so the
   * sum of the ceilings is about $65, more than a demo budget would be.
   *
   * Checked between stages, and handed to each stage as the lower of it and the
   * stage's own ceiling, so an overshoot is bounded by one stage rather than by
   * the whole pipeline.
   */
  budgetUsd?: number;
  /**
   * Pick up trip state that already exists instead of starting over.
   *
   * L1 already returns what is on disk when META exists. This additionally
   * stops L2 re-researching legs that have findings -- the expensive one, and a
   * refresh rather than a resume -- and skips L3 when a profile is stored.
   *
   * Off by default, so nothing about a terminal run changes.
   */
  resume?: boolean;
  /**
   * A limit on the size of trip the caller is willing to plan, applied once the
   * itinerary exists and before research starts.
   *
   * It is here rather than in a stage because it is not a planning rule: it is
   * whoever is paying deciding how much they will pay. Return a reason to
   * refuse, or null to continue. After L1 because legs and days are not known
   * before it; before L2 because L2 is where the money is.
   */
  checkScale?: (size: { legs: number; days: number }) => string | null;
  /**
   * What the run has spent, reported as it is spent rather than at the end.
   *
   * `measuredUsd` is money a completed `result` message accounted for. It only
   * ever goes up, and it is correct even if the process is killed a moment
   * later — which is the point: cost arrives only on a result message, so a
   * stage aborted or killed mid-stream reports nothing at all, and a caller
   * settling a budget from the return value settles zero for work that really
   * happened.
   *
   * `unmeasuredBoundUsd` is the most the unit currently in flight could still
   * add. Not an estimate of what it has spent — that is unknowable from an
   * aborted stream — but a ceiling, because a ceiling is the only honest thing
   * available and the only error direction that keeps a spend cap meaningful.
   */
  onSpend?: (spend: { measuredUsd: number; unmeasuredBoundUsd: number }) => void;
}

/** A run refused for being bigger than the caller is willing to pay for. */
export class TripTooLarge extends Error {
  constructor(reason: string) {
    super(reason);
    this.name = 'TripTooLarge';
  }
}

/** A run stopped because its own envelope ran out, not the stage's. */
export class BudgetSpent extends Error {
  constructor(
    message: string,
    /** Stages already cut short when the envelope ran out, plus the one that never started. */
    readonly truncated: string[] = [],
  ) {
    super(message);
    this.name = 'BudgetSpent';
  }
}

export interface RunOutcome {
  tripId: string;
  stateFile: string;
  report: string;
  keysWritten: number;
  l5: L5Output;
  l6: L6Output;
  telemetry: RunTelemetry;
  /**
   * Whether a correction recomputed the plan after L5 had described it.
   *
   * The caller needs it because L5's narrative is then prose about a plan that
   * no longer exists, and presenting the two together without saying so is the
   * same class of mistake as a status line that lies.
   */
  replanned: boolean;
  /**
   * Stages the run's envelope cut short, in the order they were cut.
   *
   * Empty on a run that finished within its budget, which is every run with no
   * `budgetUsd`. Non-empty means the plan is not the plan this trip would have
   * produced with money left, and whoever shows it has to say so: from the
   * outside a truncated stage and a finished one are indistinguishable, which
   * is the whole reason this is reported rather than inferred.
   */
  truncated: string[];
}

export async function runPipeline(opts: RunOptions): Promise<RunOutcome> {
  const tripId = opts.tripId ?? TRIP_ID;

  // Fail at startup if a prompt was renamed, not three stages in.
  const prompts = loadAllPrompts();
  console.log(`prompts loaded: ${Object.keys(prompts).join(', ')}`);

  // Say it out loud. A run launched from inside a Claude Code session used to
  // hand every stage that session's tool surface, which both widened the lane
  // and hid the stage's own MCP tools behind the parent's deferred-tool
  // registry. Silent either way, so it gets a line.
  const stripped = strippedSessionVariables();
  if (stripped.length > 0) {
    console.log(
      `stage subprocesses run clean: ${stripped.length} inherited session variable(s) stripped (${stripped.slice(0, 4).join(', ')}${stripped.length > 4 ? ', ...' : ''})`,
    );
  }

  const store = opts.store ?? new TripStore(tripId, opts.stateDir);
  let keyCount = 0;

  // Passive. It is handed numbers the stages already had, and records on the
  // way out whether or not the stage threw.
  const recorder = new RunRecorder({
    tripId,
    entrypoint: 'pipeline',
    fixture: opts.fixture ?? null,
    store,
  });

  // What every stage is allowed to do. The remaining budget is a function, not
  // a number, so a stage L6 re-runs reads the figure as it is then rather than
  // as it was when the pipeline started.
  // Stages the envelope, rather than their own ceiling, cut short. Collected
  // rather than inferred from the final cost: a run can finish a dollar under
  // its envelope having already truncated L2.
  const truncated: string[] = [];

  // Money accounted for by a completed result message, and the ceiling on what
  // is in flight right now. Reported on every change, because the caller has to
  // be able to settle a run that never returns.
  let measuredUsd = 0;
  let inFlightBoundUsd = 0;
  const reportSpend = () =>
    opts.onSpend?.({ measuredUsd, unmeasuredBoundUsd: inFlightBoundUsd });
  /** Around a stage: its ceiling is at risk while it runs, and nothing after. */
  const spending = async <T>(boundUsd: number, fn: () => Promise<T>): Promise<T> => {
    inFlightBoundUsd = boundUsd;
    reportSpend();
    try {
      return await fn();
    } finally {
      inFlightBoundUsd = 0;
      reportSpend();
    }
  };
  const limits: StageLimits = {
    signal: opts.signal,
    ...(opts.budgetUsd === undefined
      ? {}
      : {
          remainingUsd: () => opts.budgetUsd! - recorder.spentUsd(),
          onSpend: (delta) => {
            measuredUsd += delta;
            reportSpend();
          },
          onBudgetBound: (info) => {
            if (!truncated.includes(info.stage)) {
              truncated.push(info.stage);
              console.warn(
                `  [budget] ${info.stage} capped at $${info.remainingUsd.toFixed(2)} by the run's envelope, ` +
                  `below its own ceiling of $${info.ceilingUsd.toFixed(2)}. The plan will be short.`,
              );
            }
          },
        }),
  };

  /**
   * Between stages: stop before paying for the next one.
   *
   * Each stage already refuses to exceed what is left, so this is about the run
   * rather than the stage. There is no point starting L5 with four cents of
   * envelope, and a signal that fired while L3 was finishing should not be
   * discovered by L5 spending first.
   */
  const checkpoint = (next: RunStage): void => {
    if (opts.signal?.aborted) throw stoppedBy(limits, next);
    if (opts.budgetUsd !== undefined) {
      const spent = recorder.spentUsd();
      if (opts.budgetUsd - spent <= 0) {
        if (!truncated.includes(next)) truncated.push(next);
        throw new BudgetSpent(
          `the run's budget of $${opts.budgetUsd.toFixed(2)} is spent ($${spent.toFixed(2)} used); stopping before ${next}`,
          truncated,
        );
      }
    }
  };

  opts.onStage?.('L1');
  console.log('\n[L1] extract legs and days -- real, one constrained call plus elicitation');
  const l1 = await recorder.around(
    'L1',
    () => spending(L1_CEILING_USD, () => runL1(store, opts.tripText, tripId, opts.asker, limits)),
    (r) => ({ metrics: r.telemetry, stubbed: r.stubbed, calls: r.calls }),
  );
  keyCount += l1.keysWritten.length;
  console.log(`  ${l1.output.legs.length} legs, ${l1.output.days.length} days`);
  store.flush();

  // After L1, the first point the size is known; before L2, where the money is.
  const refusal = opts.checkScale?.({
    legs: l1.output.legs.length,
    days: l1.output.days.length,
  });
  if (refusal) throw new TripTooLarge(refusal);
  checkpoint('L2');

  // L2.0 and L2.1 do not depend on each other's results, so they are issued
  // together, and each fans out across all legs at once.
  opts.onStage?.('L2');
  console.log('\n[L2] research, both branches concurrent, fanned out across legs');
  const [attire, logistics] = await recorder.around(
    'L2',
    // Bounded by one research call, not by the whole fan-out: every completed
    // call reports its own cost, so a kill can only lose the one in flight.
    () =>
      spending(L2_CALL_CEILING_USD, () =>
        runL2(store, tripId, limits, { skipResearched: opts.resume === true }),
      ),
    ([a, b]) => ({ calls: [...(a.calls ?? []), ...(b.calls ?? [])], stubbed: a.stubbed }),
  );
  keyCount += attire.keysWritten.length + logistics.keysWritten.length;
  store.flush();

  // L3 waits for both branches. This one must stay sequential.
  checkpoint('L3');
  opts.onStage?.('L3');
  // A resumed run reuses a profile already on disk: L3 is the second most
  // expensive stage, and nothing upstream of it has changed.
  const stored = opts.resume === true ? store.get<ProfileEntry[]>(profileKey(tripId)) : undefined;
  let profile: ProfileEntry[];
  if (stored) {
    console.log(`\n[L3] skipped, reusing ${stored.length} stored entries`);
    profile = stored;
  } else {
    console.log('\n[L3] attire profile from research, net of supplied equipment');
    const l3 = await recorder.around(
      'L3',
      () => spending(L3_CEILING_USD, () => runL3(store, tripId, limits)),
      (r) => ({ metrics: r.telemetry, stubbed: r.stubbed, calls: r.calls }),
    );
    keyCount += l3.keysWritten.length;
    profile = l3.output;
  }
  store.flush();

  opts.onStage?.('L4');
  console.log('\n[L4] wardrobe join, deterministic');
  // No metrics: L4 runs no model, and a recorded zero would be
  // indistinguishable from a stage that failed to do anything.
  const l4 = await recorder.around(
    'L4',
    () => runL4(store, tripId, profile),
    (r) => ({ stubbed: r.stubbed }),
  );
  keyCount += l4.keysWritten.length;
  store.flush();

  checkpoint('L5');
  opts.onStage?.('L5');
  console.log('\n[L5] present and iterate');
  const l5 = await recorder.around(
    'L5',
    () => spending(L5_CEILING_USD, () => runL5(store, tripId, profile, l4.output, opts.asker, limits)),
    (r) => ({ metrics: r.telemetry, stubbed: r.stubbed, calls: r.calls }),
  );
  keyCount += l5.keysWritten.length;
  store.flush();

  // L6 runs the pipeline rather than sitting inside it. It only has something
  // to react to if the traveller actually answered something.
  checkpoint('L6');
  opts.onStage?.('L6');
  console.log('\n[L6] re-plan: what did those answers invalidate?');
  const l6 = await recorder.around(
    'L6',
    () =>
      spending(L6_CEILING_USD, () =>
        runL6(
          store,
          tripId,
          l5.output.answers,
          makeReplanRunner(store, tripId, profile, limits),
          limits,
        ),
      ),
    (r) => ({ metrics: r.telemetry, stubbed: r.stubbed, calls: r.calls }),
  );

  const legCount = store.keys(legsPrefix(tripId)).filter(isLegKey).length;
  const telemetry = recorder.finish(legCount);
  const stateFile = store.flush();

  const divider = '-'.repeat(74);

  /**
   * The plan as it stands now, not as L5 composed it.
   *
   * L5 renders the plan and then talks about it; L6 runs afterwards and can
   * change the numbers underneath. Returning L5's copy handed back the figures
   * the traveller's own answer had just corrected -- a laundry confirmation
   * that took underwear from 15 to 9 still printed 15. The web view never had
   * this problem because it calls renderPlan on every poll; the terminal did,
   * because it printed a string captured earlier.
   */
  const replanned = l6.output.plan;
  const narrative = l5.output.narrative
    ? replanned
      // The summary is L5's prose about the plan before the correction. Say so
      // rather than letting it stand as a description of what is above it.
      ? `${l5.output.narrative}\n\n(Written before your answers were applied. The plan above has been recomputed since.)`
      : l5.output.narrative
    : '';
  const plan = replanned ?? l5.output.report;
  const report = narrative ? `${plan}\n\n${divider}\n${narrative}` : plan;

  return {
    tripId,
    stateFile,
    report,
    keysWritten: keyCount,
    l5: l5.output,
    l6: l6.output,
    telemetry,
    truncated,
    replanned: replanned !== undefined,
  };
}
