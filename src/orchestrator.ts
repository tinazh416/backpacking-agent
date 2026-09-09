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
import { runL2 } from './stages/l2.js';
import { runL3 } from './stages/l3.js';
import { runL4 } from './stages/l4.js';
import { runL5 } from './stages/l5.js';
import type { L5Output } from './stages/l5.js';
import { runL6 } from './stages/l6.js';
import type { L6Output } from './stages/l6.js';
import { makeReplanRunner } from './l6/runner.js';

export interface RunOptions {
  tripText: string;
  tripId?: string;
  stateDir?: string;
  /** L1 elicits three fields it must not default, and L5 needs someone to talk to. */
  asker: Asker;
}

export interface RunOutcome {
  tripId: string;
  stateFile: string;
  report: string;
  keysWritten: number;
  l5: L5Output;
  l6: L6Output;
}

export async function runPipeline(opts: RunOptions): Promise<RunOutcome> {
  const tripId = opts.tripId ?? TRIP_ID;

  // Fail at startup if a prompt was renamed, not three stages in.
  const prompts = loadAllPrompts();
  console.log(`prompts loaded: ${Object.keys(prompts).join(', ')}`);

  const store = new TripStore(tripId, opts.stateDir);
  let keyCount = 0;

  console.log('\n[L1] extract legs and days -- real, one constrained call plus elicitation');
  const l1 = await runL1(store, opts.tripText, tripId, opts.asker);
  keyCount += l1.keysWritten.length;
  console.log(`  ${l1.output.legs.length} legs, ${l1.output.days.length} days`);
  store.flush();

  // L2.0 and L2.1 do not depend on each other's results, so they are issued
  // together, and each fans out across all legs at once.
  console.log('\n[L2] research, both branches concurrent, fanned out across legs');
  const [attire, logistics] = await runL2(store, tripId);
  keyCount += attire.keysWritten.length + logistics.keysWritten.length;
  store.flush();

  // L3 waits for both branches. This one must stay sequential.
  console.log('\n[L3] attire profile from research, net of supplied equipment');
  const l3 = await runL3(store, tripId);
  keyCount += l3.keysWritten.length;
  store.flush();

  console.log('\n[L4] wardrobe join, deterministic');
  const l4 = await runL4(store, tripId, l3.output);
  keyCount += l4.keysWritten.length;
  store.flush();

  console.log('\n[L5] present and iterate');
  const l5 = await runL5(store, tripId, l3.output, l4.output, opts.asker);
  keyCount += l5.keysWritten.length;
  store.flush();

  // L6 runs the pipeline rather than sitting inside it. It only has something
  // to react to if the traveller actually answered something.
  console.log('\n[L6] re-plan: what did those answers invalidate?');
  const l6 = await runL6(
    store,
    tripId,
    l5.output.answers,
    makeReplanRunner(store, tripId, l3.output),
  );

  const stateFile = store.flush();

  const divider = '-'.repeat(74);
  const report = l5.output.narrative
    ? `${l5.output.report}\n\n${divider}\n${l5.output.narrative}`
    : l5.output.report;

  return { tripId, stateFile, report, keysWritten: keyCount, l5: l5.output, l6: l6.output };
}
