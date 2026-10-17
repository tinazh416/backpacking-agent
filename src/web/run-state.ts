/**
 * The RUN record: where a web-driven run has got to.
 *
 * Every change is flushed at once. The browser reads trip state, so a change
 * that is only in memory is one a refresh cannot see.
 */

import { runKey } from '../store/keys.js';
import type { TripStore } from '../store/store.js';
import type { RunState } from '../types.js';

export const RUN_WRITER = 'web';

export function readRun(store: TripStore): RunState | undefined {
  return store.get<RunState>(runKey(store.tripId));
}

export function startRunState(store: TripStore): RunState {
  const now = new Date().toISOString();
  const run: RunState = {
    status: 'running',
    stage: null,
    pending: null,
    started_at: now,
    updated_at: now,
  };
  store.put(runKey(store.tripId), run, RUN_WRITER);
  store.flush();
  return run;
}

export function updateRun(store: TripStore, patch: Partial<RunState>): RunState {
  const current = readRun(store);
  if (!current) {
    throw new Error(`${runKey(store.tripId)} does not exist. A run is started before it is updated.`);
  }
  const run: RunState = { ...current, ...patch, updated_at: new Date().toISOString() };
  store.put(runKey(store.tripId), run, RUN_WRITER);
  store.flush();
  return run;
}
