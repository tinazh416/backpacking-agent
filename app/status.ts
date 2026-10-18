import type { TripView } from '../src/web/jobs.js';

export const STATUS_LABEL: Record<TripView['status'], string> = {
  queued: 'waiting its turn',
  running: 'running',
  awaiting_answer: 'waiting for your answer',
  // Not a failure: it gave up the run slot, and an answer brings it back.
  parked: 'paused',
  done: 'finished',
  failed: 'failed',
  interrupted: 'interrupted',
  none: 'not run from here',
};
