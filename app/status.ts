import type { TripView } from '../src/web/jobs.js';

export const STATUS_LABEL: Record<TripView['status'], string> = {
  running: 'running',
  awaiting_answer: 'waiting for your answer',
  done: 'finished',
  failed: 'failed',
  interrupted: 'interrupted',
  none: 'not run from here',
};
