/**
 * What has to be true before the first request is served.
 *
 * Next has no lifecycle hook that runs exactly once before routing, so this is
 * idempotent and called from the routes that need it. The work itself happens
 * on the first call and the rest are a boolean check.
 *
 * Order matters: claim the instance first, because every other step writes to
 * control state and a second replica must not get as far as writing anything.
 */

import { STATE_DIR, startRun } from './jobs.js';
import { CONTROL_DIR, INVITE_MODE, claimInstance } from './control.js';
import { configureRunner, reconcileOnBoot, stopForShutdown } from './runner.js';

let booted = false;
let failure: Error | undefined;

export function boot(): void {
  if (failure) throw failure;
  if (booted) return;
  booted = true;

  try {
    if (!INVITE_MODE) return;

    const instance = claimInstance();
    console.log(`control: this instance is ${instance?.id} (pid ${process.pid}), state in ${CONTROL_DIR}`);

    configureRunner({
      stateDir: STATE_DIR,
      controlDir: CONTROL_DIR,
      // The runner does not import jobs.ts, and jobs.ts does not import the
      // runner's internals. This is the one point they meet.
      launch: (request) =>
        startRun(request.tripId, request.tripText, {
          resume: request.resume,
          signal: request.signal,
          budgetUsd: request.budgetUsd,
          checkScale: request.checkScale,
          onSpend: request.onSpend,
          onEnd: request.onEnd,
        }),
    });

    const parked = reconcileOnBoot();
    if (parked.length > 0) {
      console.log(`control: ${parked.length} run(s) left by a restart, now parked: ${parked.join(', ')}`);
    }

    // A clean stop parks the run rather than orphaning it, so the visitor is
    // told it will pick up rather than watching a spinner behind nothing.
    for (const signal of ['SIGTERM', 'SIGINT'] as const) {
      process.once(signal, () => {
        stopForShutdown();
      });
    }
  } catch (err) {
    // Remembered, so the second request gets the same refusal as the first
    // rather than appearing to succeed because `booted` was already set.
    failure = err instanceof Error ? err : new Error(String(err));
    throw failure;
  }
}
