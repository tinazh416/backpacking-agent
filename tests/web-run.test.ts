/**
 * The web asker and the job around it.
 *
 * What these pin down is the claim the web app rests on: everything the page
 * shows is in trip state on disk, so a refresh mid-run -- a new reader with
 * nothing in memory -- sees the same pending question and the same progress.
 * Each test that matters therefore reads through a fresh TripStore rather than
 * the one the run is holding.
 *
 * No stage runs here. The pipeline is replaced with a function that asks and
 * writes the way one would.
 */

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { planInvalidation } from '../src/l6/invalidate.js';
import type { RunOptions, RunOutcome } from '../src/orchestrator.js';
import { classify, questionKey, runKey } from '../src/store/keys.js';
import { TripStore } from '../src/store/store.js';
import { askUser } from '../src/tools/handlers.js';
import type { Question, RunState } from '../src/types.js';
import { webAsker } from '../src/web/asker.js';
import { postAnswer, readTrip, startRun, tripIdFrom } from '../src/web/jobs.js';
import { readRun, startRunState } from '../src/web/run-state.js';

const TRIP_ID = 'web-test';

let stateDir: string;
beforeEach(() => {
  stateDir = mkdtempSync(join(tmpdir(), 'web-run-'));
});
afterEach(() => {
  rmSync(stateDir, { recursive: true, force: true });
});

function question(id: string, deferrable = true) {
  return {
    question_id: id,
    question: `What about ${id}?`,
    finding: `Research could not settle ${id}.`,
    what_it_changes: 'How many to carry.',
    deferrable,
  };
}

/** What a reader with nothing in memory sees. */
function onDisk(tripId = TRIP_ID): RunState {
  return new TripStore(tripId, stateDir).get<RunState>(runKey(tripId))!;
}

/** Let promise continuations run. */
const settle = () => new Promise((r) => setTimeout(r, 0));

describe('webAsker', () => {
  function started() {
    const store = new TripStore(TRIP_ID, stateDir);
    startRunState(store);
    return { store, asker: webAsker(store) };
  }

  it('records the pending question in trip state and resolves when it is answered', async () => {
    const { asker } = started();
    const answered = asker.ask(question('bag-capacity', false));
    await settle();

    const waiting = onDisk();
    expect(waiting.status).toBe('awaiting_answer');
    expect(waiting.pending).toMatchObject({
      question_id: 'bag-capacity',
      question: 'What about bag-capacity?',
      finding: 'Research could not settle bag-capacity.',
      what_it_changes: 'How many to carry.',
      deferrable: false,
    });

    expect(asker.answer('bag-capacity', '  40 litres  ')).toEqual({ ok: true });
    expect(await answered).toBe('40 litres');
    expect(onDisk()).toMatchObject({ status: 'running', pending: null });
  });

  it('defers a deferrable question and refuses to defer one that is not', async () => {
    const { asker } = started();
    const first = asker.ask(question('laundry'));
    await settle();
    expect(asker.answer('laundry', null)).toEqual({ ok: true });
    expect(await first).toBeNull();

    const second = asker.ask(question('bag-capacity', false));
    await settle();
    const refused = asker.answer('bag-capacity', null);
    expect(refused.ok).toBe(false);
    expect(onDisk().pending?.question_id).toBe('bag-capacity');

    asker.answer('bag-capacity', '40 litres');
    expect(await second).toBe('40 litres');
  });

  it('refuses an answer to a question that is not the one waiting', async () => {
    const { asker } = started();
    const answered = asker.ask(question('laundry'));
    await settle();

    const stale = asker.answer('rental', 'yes');
    expect(stale).toMatchObject({ ok: false });
    expect((stale as { error: string }).error).toContain('laundry');
    expect(asker.answer('laundry', '   ').ok).toBe(false);
    expect(onDisk().pending?.question_id).toBe('laundry');

    asker.answer('laundry', 'weekly');
    expect(await answered).toBe('weekly');
    expect(asker.answer('laundry', 'again').ok).toBe(false);
  });

  it('holds a second question until the first is answered', async () => {
    const { asker } = started();
    const first = asker.ask(question('one'));
    const second = asker.ask(question('two'));
    await settle();
    expect(onDisk().pending?.question_id).toBe('one');

    asker.answer('one', 'a');
    expect(await first).toBe('a');
    await settle();
    expect(onDisk()).toMatchObject({ status: 'awaiting_answer', pending: { question_id: 'two' } });

    asker.answer('two', 'b');
    expect(await second).toBe('b');
  });

  it('is an Asker: ask_user records the answer it resolves with', async () => {
    const { store, asker } = started();
    const asked = askUser(store, TRIP_ID, question('laundry'), asker.ask, 'L5');
    await settle();
    asker.answer('laundry', 'Every week at the hostel.');

    const result = await asked;
    expect(result).toMatchObject({ ok: true, answer: 'Every week at the hostel.' });
    expect(store.get<Question>(questionKey(TRIP_ID, 'laundry'))).toMatchObject({
      status: 'answered',
      answer: 'Every week at the hostel.',
    });
  });
});

describe('a run as a background job', () => {
  const outcome = (narrative: string) => ({ l5: { narrative } }) as RunOutcome;

  it('shows the stage and the pending question to a reader that starts cold', async () => {
    const run = async (opts: RunOptions) => {
      opts.onStage?.('L1');
      const capacity = await opts.asker(question('bag-capacity', false));
      opts.onStage?.('L5');
      return outcome(`Planned for ${capacity}.`);
    };

    expect(startRun(TRIP_ID, 'Six weeks in France.', { stateDir, run })).toEqual({
      ok: true,
      tripId: TRIP_ID,
    });
    await settle();

    expect(onDisk()).toMatchObject({
      status: 'awaiting_answer',
      stage: 'L1',
      pending: { question_id: 'bag-capacity' },
    });
    expect(readTrip(TRIP_ID, stateDir)).toMatchObject({ status: 'awaiting_answer', plan: null });

    expect(postAnswer(TRIP_ID, 'bag-capacity', '40 litres')).toEqual({ ok: true });
    await settle();

    expect(onDisk()).toMatchObject({
      status: 'done',
      stage: null,
      pending: null,
      narrative: 'Planned for 40 litres.',
    });
    // The job is gone, so the view is now read from disk alone.
    expect(readTrip(TRIP_ID, stateDir)?.status).toBe('done');
    expect(postAnswer(TRIP_ID, 'bag-capacity', 'again').ok).toBe(false);
  });

  it('records why a run failed, and where', async () => {
    const run = async (opts: RunOptions): Promise<RunOutcome> => {
      opts.onStage?.('L2');
      throw new Error('L2 ended with subtype "error_max_turns".');
    };
    startRun(TRIP_ID, 'Six weeks in France.', { stateDir, run });
    await settle();

    expect(onDisk()).toMatchObject({
      status: 'failed',
      stage: 'L2',
      error: 'L2 ended with subtype "error_max_turns".',
    });
  });

  it('will not start a second run on a trip that exists', async () => {
    const run = async () => outcome('');
    startRun(TRIP_ID, 'Six weeks in France.', { stateDir, run });
    await settle();

    const again = startRun(TRIP_ID, 'Six weeks in France.', { stateDir, run });
    expect(again.ok).toBe(false);
    expect(startRun('../escape', 'text', { stateDir, run }).ok).toBe(false);
    expect(startRun('empty', '   ', { stateDir, run }).ok).toBe(false);
  });

  it('reports a run nobody is driving as interrupted, not running', () => {
    // What a server restart leaves behind: state that says running, no job.
    const store = new TripStore(TRIP_ID, stateDir);
    startRunState(store);
    expect(readRun(store)?.status).toBe('running');
    expect(readTrip(TRIP_ID, stateDir)?.status).toBe('interrupted');
  });
});

describe('the RUN key', () => {
  it('is run-status, which L6 cannot drop', () => {
    const store = new TripStore(TRIP_ID, stateDir);
    startRunState(store);
    expect(classify(runKey(TRIP_ID))).toBe('run-status');
    expect(() => store.invalidate(runKey(TRIP_ID))).toThrow(/run-status/);

    const plan = planInvalidation(store, ['L3'], [runKey(TRIP_ID)]);
    expect(plan.toDrop).not.toContain(runKey(TRIP_ID));
    expect(plan.refused.map((r) => r.key)).toEqual([runKey(TRIP_ID)]);
  });
});

describe('tripIdFrom', () => {
  const now = new Date('2026-10-11T17:05:00Z');

  it('uses the name when there is one', () => {
    expect(tripIdFrom('France, Winter!', 'ignored', now)).toBe('france-winter');
  });

  it('falls back to the first line and a timestamp', () => {
    expect(tripIdFrom('', '\n  Six weeks in France #1\nmore', now)).toBe(
      'six-weeks-in-france-1-20261011-1705',
    );
    expect(tripIdFrom('', '???', now)).toBe('trip-20261011-1705');
  });
});
