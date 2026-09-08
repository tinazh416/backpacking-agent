/**
 * Entry point. npm run interactive fixtures/trip-learn-french-and-ski.txt
 *
 * Not interactive yet -- L5 is a stub and asks nothing. The name is the one
 * SETUP.md specifies, and the real L5 conversation lands here.
 */

import { existsSync, readFileSync } from 'node:fs';
import { basename } from 'node:path';
import { runPipeline } from '../src/orchestrator.js';

async function main(): Promise<void> {
  const fixture = process.argv[2] ?? 'fixtures/trip-learn-french-and-ski.txt';

  if (!existsSync(fixture)) {
    console.error(`No such fixture: ${fixture}`);
    console.error('Usage: npm run interactive <path-to-trip-text>');
    process.exitCode = 1;
    return;
  }

  const tripText = readFileSync(fixture, 'utf8');
  console.log(`fixture: ${fixture} (${tripText.length} chars)`);

  const outcome = await runPipeline({
    tripText,
    tripId: basename(fixture).replace(/\.txt$/, ''),
  });

  console.log(outcome.report);
  console.log(`\nstate: ${outcome.stateFile}  (${outcome.keysWritten} keys written)`);
  console.log('Read the state file, not this output. Does the JSON show reasoning, or only answers?');
}

main().catch((err) => {
  console.error(`\nrun failed: ${err instanceof Error ? err.message : String(err)}`);
  process.exitCode = 1;
});
