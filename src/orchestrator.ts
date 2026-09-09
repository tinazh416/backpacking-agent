/**
 * The pipeline. L1 -> (L2.0 || L2.1) -> L3 -> L4 -> L5.
 *
 * State is persisted after each stage, so a later stage never depends on an
 * earlier one having kept anything in memory. That is what makes iteration
 * cheap and, later, what makes a re-plan possible.
 *
 * L6 is specified in spec section 8a and is not built. It needs a working L5
 * to have anything to loop over.
 */

import { loadAllPrompts } from './prompts.js';
import type { Asker } from './tools/handlers.js';
import { TripStore } from './store/store.js';
import { runL1, TRIP_ID } from './stages/l1.js';
import { runL2 } from './stages/l2.js';
import { runL3 } from './stages/l3.js';
import { runL4 } from './stages/l4.js';
import { runL5 } from './stages/l5.js';

export interface RunOptions {
  tripText: string;
  tripId?: string;
  stateDir?: string;
  /** L1 elicits three fields it must not default. No asker, no run. */
  asker: Asker;
}

export interface RunOutcome {
  tripId: string;
  stateFile: string;
  report: string;
  keysWritten: number;
}

export async function runPipeline(opts: RunOptions): Promise<RunOutcome> {
  const tripId = opts.tripId ?? TRIP_ID;

  // Fail at startup if a prompt was renamed, not three stages in.
  const prompts = loadAllPrompts();
  console.log(`prompts loaded: ${Object.keys(prompts).join(', ')}`);

  const store = new TripStore(tripId, opts.stateDir);
  let keyCount = 0;

  console.log('\n[L1] extract legs and days');
  const l1 = await runL1(store, opts.tripText, tripId, opts.asker);
  keyCount += l1.keysWritten.length;
  console.log(`  ${l1.output.legs.length} legs, ${l1.output.days.length} days`);
  store.flush();

  // L2.0 and L2.1 do not depend on each other's results, so they are issued
  // together, and each fans out across all legs at once.
  console.log('\n[L2] research, both branches concurrent, fanned out across legs');
  const [attire, logistics] = await runL2(store, tripId);
  keyCount += attire.keysWritten.length + logistics.keysWritten.length;
  console.log(`  L2.0 conditions: ${attire.keysWritten.length} records`);
  console.log(`  L2.1 logistics:  ${logistics.keysWritten.length} records`);
  store.flush();

  // L3 waits for both branches. This one must stay sequential.
  console.log('\n[L3] attire profile from research, net of supplied equipment');
  const l3 = await runL3(store, tripId);
  keyCount += l3.keysWritten.length;
  console.log(`  ${l3.output.length} profile entries`);
  store.flush();

  console.log('\n[L4] wardrobe join, deterministic');
  const l4 = await runL4(store, tripId, l3.output);
  keyCount += l4.keysWritten.length;
  store.flush();

  console.log('\n[L5] present and iterate');
  const l5 = await runL5(store, tripId, l3.output, l4.output);
  const stateFile = store.flush();

  return { tripId, stateFile, report: l5.output, keysWritten: keyCount };
}
