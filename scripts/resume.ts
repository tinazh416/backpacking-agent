/**
 * Recompute L3, L4 and L5 against trip state that already exists.
 *
 * The refresh path from the spec, and the reason state is persisted after every
 * stage. L1 costs a model call and a conversation; L2 costs twelve web-research
 * calls and most of the money. Neither has to be paid again to change what
 * happens downstream of them.
 *
 *   npm run resume trip-learn-french-and-ski
 *
 * `--l4-only` skips L3 as well, which is enough when the change is to the
 * arithmetic rather than to the profile.
 */

import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { TripStore } from '../src/store/store.js';
import { profileKey } from '../src/store/keys.js';
import { runL3 } from '../src/stages/l3.js';
import { runL4 } from '../src/stages/l4.js';
import { runL5 } from '../src/stages/l5.js';
import type { ProfileEntry } from '../src/types.js';
import { deferAllAsker, terminalAsker } from '../src/asker.js';
import { runL6 } from '../src/stages/l6.js';
import { makeReplanRunner } from '../src/l6/runner.js';
import { RunRecorder } from '../src/telemetry.js';
import { renderRuns } from '../src/runs-report.js';
import { isLegKey, legsPrefix } from '../src/store/keys.js';

/**
 * A terminal asker when there is a terminal. PACKING_ANSWER_ALL answers every
 * question with one canned string -- purely so the re-plan loop can be
 * exercised without a person present, since L5 invents its own question_ids and
 * they cannot be scripted ahead of time.
 */
function interactiveAsker() {
  const answerAll = process.env.PACKING_ANSWER_ALL;
  if (answerAll) {
    console.log('PACKING_ANSWER_ALL is set: every question gets a scripted answer.');
    return terminalAsker({ answerAll });
  }
  return process.stdin.isTTY === true ? terminalAsker() : deferAllAsker;
}

async function main(): Promise<void> {
  const tripId = process.argv[2];
  const l4Only = process.argv.includes('--l4-only');
  // `--state <dir>` resumes a copy. With PACKING_ANSWER_ALL, L5 records its
  // canned answers as QUESTION and DECISION keys, which must never land in a
  // real trip.
  const stateFlag = process.argv.indexOf('--state');
  const stateDir = stateFlag === -1 ? 'state' : process.argv[stateFlag + 1];

  if (!tripId || tripId.startsWith('--') || !stateDir) {
    console.error('Usage: npm run resume <tripId> [--l4-only] [--state <dir>]');
    process.exitCode = 1;
    return;
  }
  const file = join(stateDir, `${tripId}.json`);
  if (!existsSync(file)) {
    console.error(`No trip state at ${file}. Run the pipeline first.`);
    process.exitCode = 1;
    return;
  }

  const store = new TripStore(tripId, stateDir);
  const recorder = new RunRecorder({
    tripId,
    entrypoint: l4Only ? 'resume --l4-only' : 'resume',
    store,
  });
  const research = store.keys().filter((k) => k.includes('#RESEARCH#')).length;
  console.log(`resuming ${tripId}: ${store.keys().length} keys, ${research} research batches on disk`);

  let profile = store.get<ProfileEntry[]>(profileKey(tripId));

  if (l4Only) {
    if (!profile) {
      console.error('--l4-only needs an existing PROFILE. Drop the flag to regenerate it.');
      process.exitCode = 1;
      return;
    }
    console.log(`\n[L3] skipped, reusing ${profile.length} stored entries`);
  } else {
    console.log('\n[L3] attire profile from research, net of supplied equipment');
    profile = (
      await recorder.around(
        'L3',
        () => runL3(store, tripId),
        (r) => ({ metrics: r.telemetry, stubbed: r.stubbed, calls: r.calls }),
      )
    ).output;
    store.flush();
  }

  console.log('\n[L4] wardrobe join, deterministic');
  // No metrics: L4 runs no model. See the note in the orchestrator.
  const l4 = await recorder.around(
    'L4',
    () => runL4(store, tripId, profile!),
    (r) => ({ stubbed: r.stubbed }),
  );
  store.flush();

  console.log('\n[L5] present and iterate');
  const l5 = await recorder.around(
    'L5',
    () => runL5(store, tripId, profile!, l4.output, interactiveAsker()),
    (r) => ({ metrics: r.telemetry, stubbed: r.stubbed, calls: r.calls }),
  );
  const stateFile = store.flush();

  console.log('\n[L6] re-plan: what did those answers invalidate?');
  const l6 = await recorder.around(
    'L6',
    () => runL6(store, tripId, l5.output.answers, makeReplanRunner(store, tripId, profile!)),
    (r) => ({ metrics: r.telemetry, stubbed: r.stubbed, calls: r.calls }),
  );
  const legCount = store.keys(legsPrefix(tripId)).filter(isLegKey).length;
  const record = recorder.finish(legCount);
  const stateFile2 = store.flush();
  for (const p of l6.output.passes) {
    // What ran, then what was asked for. These were one number printed as
    // "re-ran", and a pass that planned L4 and L5 and ran only L4 was written
    // up in RUN-NOTES as having re-run both.
    const planned = p.stages.join(', ');
    const ran = p.ran.length > 0 ? p.ran.join(', ') : 'nothing';
    console.log(
      `  re-ran ${ran}${ran === planned ? '' : ` (of ${planned} reached)`} -- ${p.reasoning}`,
    );
  }
  if (l6.output.passes.length === 0) console.log(`  no re-plan: ${l6.output.stopped}`);

  console.log(l5.output.report);
  if (l5.output.narrative) {
    console.log(`
${'-'.repeat(74)}
${l5.output.narrative}`);
  }
  console.log(`
state: ${stateFile}`);
  // The run that just happened, as `npm run runs` would show it.
  console.log(renderRuns([record]));
}

main().catch((err) => {
  console.error(`\nresume failed: ${err instanceof Error ? err.message : String(err)}`);
  process.exitCode = 1;
});
