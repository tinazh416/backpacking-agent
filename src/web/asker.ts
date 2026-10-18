/**
 * Putting a question to the person in a browser.
 *
 * The same Asker the terminal implements, with the waiting moved out of the
 * process's stdin. The question is recorded in trip state as pending; the
 * answer arrives as a write to that question's own QUESTION record; and the
 * asker polls state until the record is settled. The stage sees no difference.
 *
 * **The medium is trip state, not a promise.** It used to be a resolver held in
 * this closure, which meant an answer existed nowhere until the moment it was
 * consumed: a request could only deliver one by calling into the same process,
 * and an answer accepted a tick before the server stopped was gone. Now
 * recordAnswer writes and flushes, and the answer is on disk before any stage
 * reads it. Because askUser short-circuits on an existing QUESTION record, an
 * answer written for a run that then died is picked up by the next run over the
 * same trip rather than being asked again.
 *
 * What this still does not do is cross a process boundary. TripStore reads its
 * file once, at construction, so the poll sees a write made through the store
 * the run is holding -- which is the store the route is required to use anyway
 * (CLAUDE.md: a watcher shares the run's store). A worker in another process
 * would additionally need the store to re-read. That is the only piece missing,
 * and it is now the only piece.
 */

import type { Asker } from '../tools/handlers.js';
import { questionKey } from '../store/keys.js';
import type { TripStore } from '../store/store.js';
import type { PendingQuestion, Question } from '../types.js';
import { readRun, updateRun } from './run-state.js';

export type AnswerResult = { ok: true } | { ok: false; error: string };

/** How often the asker looks in state for an answer. */
export const ANSWER_POLL_MS = 250;

/**
 * How long a question the plan can proceed without waits before it defers
 * itself. A visitor who closes the tab should not hold a run open.
 *
 * Deferrable only. A question the plan cannot proceed without is never
 * defaulted and never timed out -- see the note on waitFor.
 */
export const DEFER_AFTER_MS = 5 * 60 * 1000;

export const ANSWER_WRITER = 'web';

export interface WebAskerOptions {
  pollMs?: number;
  deferAfterMs?: number;
  /** Injected by tests, which cannot wait five minutes. */
  now?: () => number;
  /**
   * The run's abort. Without it this loop outlives the run that started it.
   *
   * A stage aborted mid-question throws out of its `for await` and ends, but
   * the tool handler is still awaiting this promise -- so the poll would go on
   * forever, on a timer, reading a store for a run that no longer exists. The
   * park path aborts a run precisely while it is waiting here, so that is not a
   * corner case; it is the common one.
   */
  signal?: AbortSignal;
}

export interface WebAsker {
  ask: Asker;
}

/** Settled: the traveller has answered or deferred it, so the asker is done waiting. */
function settled(record: Question | undefined): record is Question {
  return record !== undefined && record.status !== 'open';
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export function webAsker(store: TripStore, options: WebAskerOptions = {}): WebAsker {
  const pollMs = options.pollMs ?? ANSWER_POLL_MS;
  const deferAfterMs = options.deferAfterMs ?? DEFER_AFTER_MS;
  const now = options.now ?? (() => Date.now());

  // One question at a time is the tool's contract, but a model can still issue
  // two ask_user calls in one turn. The second waits its turn here rather than
  // overwriting the first, which would leave a stage waiting on a question the
  // page no longer shows.
  let queue: Promise<unknown> = Promise.resolve();

  /**
   * Put the question in state, then wait for its record to settle.
   *
   * A non-deferrable question waits without a deadline. There is no honest
   * alternative: the value cannot be defaulted and a recorded question is never
   * re-asked, so a timeout here would either invent an answer or end a run over
   * a question that could have been asked up front. The three L1 requires are
   * collected before the run starts, which is what makes that bound acceptable
   * -- a run can only reach this branch on a question the model itself marked
   * as unanswerable-by-default.
   */
  const waitFor = async (q: Parameters<Asker>[0]): Promise<string | null> => {
    const key = questionKey(store.tripId, q.question_id);

    // Already on record: askUser normally catches this before the asker is
    // called, but an answer written for a previous attempt at the same trip
    // reaches here if the stage asks again.
    const already = store.get<Question>(key);
    if (settled(already)) return already.answer ?? null;

    const question: PendingQuestion = {
      question_id: q.question_id,
      question: q.question,
      finding: q.finding,
      what_it_changes: q.what_it_changes,
      ...(q.options && q.options.length > 0 ? { options: q.options } : {}),
      deferrable: q.deferrable,
      asked_at: new Date().toISOString(),
    };
    updateRun(store, { status: 'awaiting_answer', pending: question });
    const startedAt = now();

    for (;;) {
      await sleep(pollMs);

      // Checked first: a run that has been parked or abandoned must not record
      // an answer that arrived in the same tick as its own abort.
      if (options.signal?.aborted) {
        throw options.signal.reason instanceof Error
          ? options.signal.reason
          : new Error(String(options.signal.reason ?? 'the run was stopped'));
      }

      const record = store.get<Question>(key);
      if (settled(record)) {
        clearPending(store);
        return record.answer ?? null;
      }

      if (q.deferrable && now() - startedAt >= deferAfterMs) {
        // Returning null is the deferral. askUser writes the record, so the
        // deferral is recorded exactly once and by the same code path a
        // deliberate "Defer" goes through.
        clearPending(store);
        return null;
      }
    }
  };

  return {
    ask: (q) => {
      const answered = queue.then(() => waitFor(q));
      queue = answered;
      return answered;
    },
  };
}

/**
 * Only a run still waiting goes back to running. One that failed while the
 * question was up stays failed.
 */
function clearPending(store: TripStore): void {
  if (readRun(store)?.status === 'awaiting_answer') {
    updateRun(store, { status: 'running', pending: null });
  }
}

/**
 * Record an answer to the pending question. `null` defers it.
 *
 * This is the whole delivery mechanism: it writes the QUESTION record and
 * flushes. It does not resolve anything and does not need the asker, which is
 * what lets a route hand an answer to a run it has no handle on. RunState is
 * left to the asker, because only the asker knows whether the run is still
 * there to move on.
 */
export function recordAnswer(
  store: TripStore,
  questionId: string,
  answer: string | null,
): AnswerResult {
  const run = readRun(store);
  const pending = run?.pending;

  // Checked before "nothing is waiting", because a second answer to a question
  // just answered finds the pending slot already cleared, and "there is no
  // question" is the wrong thing to say about one that was answered a moment
  // ago.
  const existing = store.get<Question>(questionKey(store.tripId, questionId));
  if (settled(existing)) {
    return {
      ok: false,
      error:
        existing.status === 'answered'
          ? `"${questionId}" has already been answered: ${existing.answer}`
          : `"${questionId}" was already ${existing.status} and is not asked again.`,
    };
  }

  if (!pending) {
    return { ok: false, error: 'No question is waiting for an answer.' };
  }
  if (pending.question_id !== questionId) {
    return {
      ok: false,
      error: `That answer is for "${questionId}", but the question waiting is "${pending.question_id}". Reload to see it.`,
    };
  }

  const text = answer === null ? null : answer.trim();
  if (text === null && !pending.deferrable) {
    return { ok: false, error: 'This question cannot be deferred. It has to be answered to continue.' };
  }
  if (text !== null && text.length === 0) {
    return { ok: false, error: 'The answer is empty.' };
  }

  writeAnswer(store, pending, text, ANSWER_WRITER);
  return { ok: true };
}

/**
 * The QUESTION record an answer produces. Shaped to match what askUser writes,
 * so a question answered through the browser and one answered in the terminal
 * are the same record -- including the finding and what it changes, which the
 * page shows alongside the answer.
 *
 * askUser writes it again when it picks the answer up. Overwriting is legal on
 * a human-authored key, and the second write is what makes the record correct
 * even when the first never happened, as on the terminal path.
 */
export function writeAnswer(
  store: TripStore,
  question: Pick<PendingQuestion, 'question_id' | 'question' | 'finding' | 'what_it_changes'>,
  answer: string | null,
  writtenBy: string,
): void {
  const record: Question & { finding: string; what_it_changes: string } = {
    question_id: question.question_id,
    asked: question.question,
    status: answer === null ? 'deferred' : 'answered',
    ...(answer === null ? {} : { answer }),
    asked_at: new Date().toISOString(),
    finding: question.finding,
    what_it_changes: question.what_it_changes,
  };
  store.put(questionKey(store.tripId, question.question_id), record, writtenBy);
  store.flush();
}
