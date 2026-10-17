/**
 * What has been run against a trip, and what looks wrong.
 *
 *   npm run runs trip-learn-french-and-ski
 *
 * Reads the append-only TELEMETRY records out of trip state and prints them.
 * It writes nothing and calls no model: a run that already happened is on
 * disk, and asking about it should not cost anything.
 */

import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { TripStore } from '../src/store/store.js';
import { telemetryPrefix } from '../src/store/keys.js';
import { renderRuns } from '../src/runs-report.js';
import type { RunTelemetry } from '../src/types.js';

function main(): void {
  const tripId = process.argv[2];
  const stateFlag = process.argv.indexOf('--state');
  const stateDir = stateFlag === -1 ? 'state' : process.argv[stateFlag + 1];

  if (!tripId || tripId.startsWith('--') || !stateDir) {
    console.error('Usage: npm run runs <tripId> [--state <dir>]');
    process.exitCode = 1;
    return;
  }

  const file = join(stateDir, `${tripId}.json`);
  if (!existsSync(file)) {
    console.error(`No trip state at ${file}.`);
    process.exitCode = 1;
    return;
  }

  const store = new TripStore(tripId, stateDir);
  const runs = store.list<RunTelemetry>(telemetryPrefix(tripId));
  console.log(renderRuns(runs));
}

main();
