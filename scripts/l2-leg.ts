/**
 * One L2 research call, for checking the lane before paying for the fan-out.
 *
 *   npm run l2-leg trip-learn-french-and-ski leg-1-chamonix L2.1
 *
 * This exists because the fan-out's failure mode was not a crash. The call
 * ended "success", cost real money, did good research, and recorded none of it
 * — `write_research` was never in the subprocess, because its declared shape
 * could not be converted to JSON Schema and the MCP server listed nothing.
 * Twelve calls is an expensive place to discover that.
 *
 * `--state <dir>` runs against a copy of trip state, so a verification does not
 * append research to the real file. Research keys are append-only and keyed by
 * `as_of`, so a second run on the same day would be rejected rather than
 * silently duplicated — which is correct, and also not what you want from a
 * smoke test.
 */

import { existsSync, mkdirSync, copyFileSync } from 'node:fs';
import { join } from 'node:path';
import { TripStore } from '../src/store/store.js';
import { runL2Leg } from '../src/stages/l2.js';
import { strippedSessionVariables } from '../src/stages/env.js';
import type { Branch } from '../src/stages/l2.js';

function arg(flag: string): string | undefined {
  const i = process.argv.indexOf(flag);
  return i === -1 ? undefined : process.argv[i + 1];
}

async function main(): Promise<void> {
  const positional = process.argv.slice(2).filter((a) => !a.startsWith('--'));
  const [tripId, legId, branchArg] = positional;
  const branch = (branchArg ?? 'L2.1') as Branch;

  if (!tripId || !legId) {
    console.error('Usage: npm run l2-leg <tripId> <legId> [L2.0|L2.1] [--state <dir>]');
    process.exitCode = 1;
    return;
  }
  if (branch !== 'L2.0' && branch !== 'L2.1') {
    console.error(`Branch must be L2.0 or L2.1, not "${branch}".`);
    process.exitCode = 1;
    return;
  }

  let stateDir = arg('--state');
  if (stateDir) {
    // Work on a copy, so a smoke test never appends to the real trip.
    mkdirSync(stateDir, { recursive: true });
    const source = join('state', `${tripId}.json`);
    const target = join(stateDir, `${tripId}.json`);
    if (existsSync(source)) {
      copyFileSync(source, target);
      console.log(`state copied to ${stateDir} — the real file is untouched`);
    } else if (existsSync(target)) {
      // Nothing in state/ to copy, but a prepared copy is already here.
      console.log(`no ${source}; using the trip state already in ${stateDir}`);
    } else {
      console.error(`No trip state at ${source} or ${target}.`);
      process.exitCode = 1;
      return;
    }
  } else {
    stateDir = 'state';
  }

  const stripped = strippedSessionVariables();
  console.log(
    stripped.length > 0
      ? `stripping ${stripped.length} inherited session variable(s): ${stripped.join(', ')}`
      : 'no inherited Claude Code session variables to strip',
  );

  const store = new TripStore(tripId, stateDir);
  const before = store.keys().filter((k) => k.includes('#RESEARCH#')).length;

  console.log(`\n[${branch}] ${legId} — one call, budget $2\n`);
  const { value, costUsd } = await runL2Leg(store, tripId, legId, branch);
  store.flush();

  const after = store.keys().filter((k) => k.includes('#RESEARCH#'));
  console.log(`\n[${branch}] ${legId}: ${value.batches} batches, ${value.findings} findings, $${costUsd.toFixed(4)}`);
  // What the call actually spent itself on. api_duration_ms is deliberately
  // not turned into a percentage: it sums overlapping model requests and
  // measured 192.3s against 176.0s of wall clock, so "wall minus api" goes
  // negative. Searches and seconds-per-turn are the honest pair.
  const perTurn = value.turns > 0 ? (value.durationMs / 1000 / value.turns).toFixed(1) : '-';
  console.log(
    `  ${(value.durationMs / 1000).toFixed(1)}s wall over ${value.turns}/24 turns ` +
      `(${perTurn}s/turn), ${value.webCalls} web searches`,
  );
  if (value.resolvedLaundry) console.log(`  laundry_access resolved to "${value.resolvedLaundry}"`);
  if (value.rejections.length > 0) {
    console.log(`  ${value.rejections.length} rejected batch(es):`);
    for (const r of value.rejections) console.log(`    ${r.slice(0, 200)}`);
  }

  // Re-read the store rather than believing the counters. This is the check the
  // fan-out failure would have caught.
  console.log(`\n  research keys: ${before} -> ${after.length}`);
  for (const k of after.filter((k) => k.includes(legId))) console.log(`    ${k}`);

  if (after.length === before) {
    console.error('\nFAILED: the call returned but wrote nothing to the store.');
    process.exitCode = 1;
    return;
  }
  console.log('\nOK: the tool is attached and findings reached the store.');
}

main().catch((err) => {
  console.error(`\nl2-leg failed: ${err instanceof Error ? err.message : String(err)}`);
  process.exitCode = 1;
});
