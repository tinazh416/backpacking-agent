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
import { isLegKey, legsPrefix } from './store/keys.js';
import type { RunStage, RunTelemetry } from './types.js';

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
}

export interface RunOutcome {
  tripId: string;
  stateFile: string;
  report: string;
  keysWritten: number;
  l5: L5Output;
  l6: L6Output;
  telemetry: RunTelemetry;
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

  opts.onStage?.('L1');
  console.log('\n[L1] extract legs and days -- real, one constrained call plus elicitation');
  const l1 = await recorder.around(
    'L1',
    () => runL1(store, opts.tripText, tripId, opts.asker),
    (r) => ({ metrics: r.telemetry, stubbed: r.stubbed, calls: r.calls }),
  );
  keyCount += l1.keysWritten.length;
  console.log(`  ${l1.output.legs.length} legs, ${l1.output.days.length} days`);
  store.flush();

  // L2.0 and L2.1 do not depend on each other's results, so they are issued
  // together, and each fans out across all legs at once.
  opts.onStage?.('L2');
  console.log('\n[L2] research, both branches concurrent, fanned out across legs');
  const [attire, logistics] = await recorder.around(
    'L2',
    () => runL2(store, tripId),
    ([a, b]) => ({ calls: [...(a.calls ?? []), ...(b.calls ?? [])], stubbed: a.stubbed }),
  );
  keyCount += attire.keysWritten.length + logistics.keysWritten.length;
  store.flush();

  // L3 waits for both branches. This one must stay sequential.
  opts.onStage?.('L3');
  console.log('\n[L3] attire profile from research, net of supplied equipment');
  const l3 = await recorder.around(
    'L3',
    () => runL3(store, tripId),
    (r) => ({ metrics: r.telemetry, stubbed: r.stubbed, calls: r.calls }),
  );
  keyCount += l3.keysWritten.length;
  store.flush();

  opts.onStage?.('L4');
  console.log('\n[L4] wardrobe join, deterministic');
  // No metrics: L4 runs no model, and a recorded zero would be
  // indistinguishable from a stage that failed to do anything.
  const l4 = await recorder.around(
    'L4',
    () => runL4(store, tripId, l3.output),
    (r) => ({ stubbed: r.stubbed }),
  );
  keyCount += l4.keysWritten.length;
  store.flush();

  opts.onStage?.('L5');
  console.log('\n[L5] present and iterate');
  const l5 = await recorder.around(
    'L5',
    () => runL5(store, tripId, l3.output, l4.output, opts.asker),
    (r) => ({ metrics: r.telemetry, stubbed: r.stubbed, calls: r.calls }),
  );
  keyCount += l5.keysWritten.length;
  store.flush();

  // L6 runs the pipeline rather than sitting inside it. It only has something
  // to react to if the traveller actually answered something.
  opts.onStage?.('L6');
  console.log('\n[L6] re-plan: what did those answers invalidate?');
  const l6 = await recorder.around(
    'L6',
    () =>
      runL6(store, tripId, l5.output.answers, makeReplanRunner(store, tripId, l3.output)),
    (r) => ({ metrics: r.telemetry, stubbed: r.stubbed, calls: r.calls }),
  );

  const legCount = store.keys(legsPrefix(tripId)).filter(isLegKey).length;
  const telemetry = recorder.finish(legCount);
  const stateFile = store.flush();

  const divider = '-'.repeat(74);
  const report = l5.output.narrative
    ? `${l5.output.report}\n\n${divider}\n${l5.output.narrative}`
    : l5.output.report;

  return {
    tripId,
    stateFile,
    report,
    keysWritten: keyCount,
    l5: l5.output,
    l6: l6.output,
    telemetry,
  };
}
