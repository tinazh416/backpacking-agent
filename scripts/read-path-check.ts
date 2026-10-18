/**
 * Load the read path and render every plan on file.
 *
 * The deployable viewer serves stored plans with no model credentials, and the
 * claim that makes it safe is that rendering a plan reaches neither the Agent
 * SDK nor anything that would want one. That claim was wrong once already --
 * jobs.ts statically imported the orchestrator, so merely listing trips loaded
 * the whole agent -- and it was found by accident rather than by checking.
 *
 * This script does not inspect anything. It imports what the viewer imports and
 * does what the viewer does, and the proof is running it with the SDK moved
 * aside, where an import either resolves or it does not:
 *
 *     mv node_modules/@anthropic-ai/claude-agent-sdk{,.hidden}
 *     npx tsx scripts/read-path-check.ts
 *     mv node_modules/@anthropic-ai/claude-agent-sdk{.hidden,}
 *
 * Kept as a script rather than done by hand because the read path grows one
 * innocuous-looking import at a time, and the last two were a shared constant
 * and a lazy import that only looked lazy.
 */

import { listTrips, readTrip } from '../src/web/jobs.js';

const trips = listTrips();
console.log(`read path loaded; listTrips: ${trips.length} trip(s)`);
for (const t of trips) {
  const view = readTrip(t.trip_id);
  console.log(
    view
      ? `  ${t.trip_id}: ${view.legs.length} legs, plan ${view.plan?.length ?? 0} chars`
      : `  ${t.trip_id}: could not be read`,
  );
}
