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

async function main(): Promise<void> {
  const tripId = process.argv[2];
  const l4Only = process.argv.includes('--l4-only');

  if (!tripId) {
    console.error('Usage: npm run resume <tripId> [--l4-only]');
    process.exitCode = 1;
    return;
  }
  const file = join('state', `${tripId}.json`);
  if (!existsSync(file)) {
    console.error(`No trip state at ${file}. Run the pipeline first.`);
    process.exitCode = 1;
    return;
  }

  const store = new TripStore(tripId);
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
    profile = (await runL3(store, tripId)).output;
    store.flush();
  }

  console.log('\n[L4] wardrobe join, deterministic');
  const l4 = await runL4(store, tripId, profile!);
  store.flush();

  console.log('\n[L5] present and iterate');
  const l5 = await runL5(store, tripId, profile!, l4.output);
  const stateFile = store.flush();

  console.log(l5.output);
  console.log(`\nstate: ${stateFile}`);
}

main().catch((err) => {
  console.error(`\nresume failed: ${err instanceof Error ? err.message : String(err)}`);
  process.exitCode = 1;
});
