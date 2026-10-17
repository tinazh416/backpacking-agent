/**
 * Putting a question to the person in a browser.
 *
 * The same Asker the terminal implements, with the waiting moved out of the
 * process's stdin: the question is recorded in trip state as pending, and the
 * promise resolves when an answer is posted for it. The stage sees no
 * difference.
 *
 * The pending question is in trip state rather than only in this closure so
 * that the page can be closed, refreshed or opened somewhere else while the
 * stage waits. The resolver cannot be persisted, so the wait itself does not
 * survive the server process -- see jobs.ts for how that is reported.
 */

import type { Asker } from '../tools/handlers.js';
import type { TripStore } from '../store/store.js';
import type { PendingQuestion } from '../types.js';
import { readRun, updateRun } from './run-state.js';

export type AnswerResult = { ok: true } | { ok: false; error: string };

export interface WebAsker {
  ask: Asker;
  /** Post an answer to the pending question. `null` defers it. */
  answer(questionId: string, answer: string | null): AnswerResult;
}

export function webAsker(store: TripStore): WebAsker {
  let waiting: { question: PendingQuestion; resolve: (answer: string | null) => void } | undefined;
  // One question at a time is the tool's contract, but a model can still issue
  // two ask_user calls in one turn. The second waits its turn here rather than
  // overwriting the first, which would leave a stage waiting on a question the
  // page no longer shows.
  let queue: Promise<unknown> = Promise.resolve();

  const put = (q: Parameters<Asker>[0]): Promise<string | null> =>
    new Promise((resolve) => {
      const question: PendingQuestion = {
        question_id: q.question_id,
        question: q.question,
        finding: q.finding,
        what_it_changes: q.what_it_changes,
        ...(q.options && q.options.length > 0 ? { options: q.options } : {}),
        deferrable: q.deferrable,
        asked_at: new Date().toISOString(),
      };
      waiting = { question, resolve };
      updateRun(store, { status: 'awaiting_answer', pending: question });
    });

  return {
    ask: (q) => {
      const answered = queue.then(() => put(q));
      queue = answered;
      return answered;
    },

    answer(questionId, answer) {
      if (!waiting) {
        return { ok: false, error: 'No question is waiting for an answer.' };
      }
      const { question, resolve } = waiting;
      if (question.question_id !== questionId) {
        return {
          ok: false,
          error: `That answer is for "${questionId}", but the question waiting is "${question.question_id}". Reload to see it.`,
        };
      }
      const text = answer === null ? null : answer.trim();
      if (text === null && !question.deferrable) {
        return { ok: false, error: 'This question cannot be deferred. It has to be answered to continue.' };
      }
      if (text !== null && text.length === 0) {
        return { ok: false, error: 'The answer is empty.' };
      }
      waiting = undefined;
      // Only a run that is still waiting goes back to running. One that failed
      // while the question was up stays failed.
      if (readRun(store)?.status === 'awaiting_answer') {
        updateRun(store, { status: 'running', pending: null });
      }
      resolve(text);
      return { ok: true };
    },
  };
}
