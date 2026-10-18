/**
 * The web asker and the job around it.
 *
 * What these pin down is the claim the web app rests on: everything the page
 * shows is in trip state on disk, so a refresh mid-run -- a new reader with
 * nothing in memory -- sees the same pending question and the same progress.
 * Each test that matters therefore reads through a fresh TripStore rather than
 * the one the run is holding.
 *
 * Since the answer path became durable there is a second claim: the answer
 * itself is a record on disk before any stage reads it. Nothing here calls into
 * the asker to deliver one, because nothing in production does either.
 *
 * No stage runs here. The pipeline is replaced with a function that asks and
 * writes the way one would.
 */

import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { REQUIRED_ELICITATIONS } from '../src/elicitations.js';
import { planInvalidation } from '../src/l6/invalidate.js';
import type { RunOptions, RunOutcome } from '../src/orchestrator.js';
import { classify, metaKey, questionKey, runKey } from '../src/store/keys.js';
import { TripStore } from '../src/store/store.js';
import { askUser } from '../src/tools/handlers.js';
import type { Question, RunState } from '../src/types.js';
import { recordAnswer, webAsker } from '../src/web/asker.js';
import type { Elicited } from '../src/web/jobs.js';
import { listTrips, postAnswer, readTrip, startRun, tripIdFrom } from '../src/web/jobs.js';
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

/** Every elicitation answered, which is what the submit form sends. */
const ELICITED: Elicited = Object.fromEntries(
  REQUIRED_ELICITATIONS.map((r) => [r.id, `answer to ${r.id}`]),
);

/** What a reader with nothing in memory sees. */
function onDisk(tripId = TRIP_ID): RunState {
  return new TripStore(tripId, stateDir).get<RunState>(runKey(tripId))!;
}

/** Let promise continuations run. */
const settle = () => new Promise((r) => setTimeout(r, 0));

/**
 * Wait for state to say something. The asker polls, so a write is not visible
 * to it on the next microtask the way resolving a promise was.
 */
async function until(what: string, predicate: () => boolean, timeoutMs = 2000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!predicate()) {
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${what}`);
    await new Promise((r) => setTimeout(r, 2));
  }
}

describe('webAsker', () => {
  function started(deferAfterMs = 60_000) {
    const store = new TripStore(TRIP_ID, stateDir);
    startRunState(store);
    return { store, asker: webAsker(store, { pollMs: 2, deferAfterMs }) };
  }

  it('records the pending question in trip state and resolves from the answer on disk', async () => {
    const { store, asker } = started();
    const answered = asker.ask(question('bag-capacity', false));
    await until('the question to be pending', () => onDisk().status === 'awaiting_answer');

    const waiting = onDisk();
    expect(waiting.pending).toMatchObject({
      question_id: 'bag-capacity',
      question: 'What about bag-capacity?',
      finding: 'Research could not settle bag-capacity.',
      what_it_changes: 'How many to carry.',
      deferrable: false,
    });

    expect(recordAnswer(store, 'bag-capacity', '  40 litres  ')).toEqual({ ok: true });

    // The answer is on disk before the stage has read it. This is the whole
    // point of the change: a resolver held nothing a reader could see.
    expect(
      new TripStore(TRIP_ID, stateDir).get<Question>(questionKey(TRIP_ID, 'bag-capacity')),
    ).toMatchObject({ status: 'answered', answer: '40 litres' });

    expect(await answered).toBe('40 litres');
    await until('the run to resume', () => onDisk().status === 'running');
    expect(onDisk().pending).toBeNull();
  });

  it('defers a deferrable question and refuses to defer one that is not', async () => {
    const { store, asker } = started();
    const first = asker.ask(question('laundry'));
    await until('laundry to be pending', () => onDisk().pending?.question_id === 'laundry');
    expect(recordAnswer(store, 'laundry', null)).toEqual({ ok: true });
    expect(await first).toBeNull();

    const second = asker.ask(question('bag-capacity', false));
    await until('bag-capacity to be pending', () => onDisk().pending?.question_id === 'bag-capacity');
    const refused = recordAnswer(store, 'bag-capacity', null);
    expect(refused.ok).toBe(false);
    expect(onDisk().pending?.question_id).toBe('bag-capacity');

    recordAnswer(store, 'bag-capacity', '40 litres');
    expect(await second).toBe('40 litres');
  });

  it('defers a deferrable question nobody answers, and records it as deferred', async () => {
    const { store, asker } = started(20);
    const asked = askUser(store, TRIP_ID, question('laundry'), asker.ask, 'L5');

    expect(await asked).toMatchObject({ ok: true, answer: null });
    expect(store.get<Question>(questionKey(TRIP_ID, 'laundry'))).toMatchObject({
      status: 'deferred',
    });
    // The question is off the page and the run has moved on.
    expect(onDisk()).toMatchObject({ status: 'running', pending: null });
  });

  it('does not time out a question that cannot be deferred', async () => {
    const { store, asker } = started(20);
    const answered = asker.ask(question('bag-capacity', false));
    await until('bag-capacity to be pending', () => onDisk().pending?.question_id === 'bag-capacity');

    // Well past the deadline a deferrable question would have taken.
    await new Promise((r) => setTimeout(r, 60));
    expect(onDisk()).toMatchObject({
      status: 'awaiting_answer',
      pending: { question_id: 'bag-capacity' },
    });

    recordAnswer(store, 'bag-capacity', '40 litres');
    expect(await answered).toBe('40 litres');
  });

  it('refuses an answer to a question that is not the one waiting', async () => {
    const { store, asker } = started();
    const answered = asker.ask(question('laundry'));
    await until('laundry to be pending', () => onDisk().pending?.question_id === 'laundry');

    const stale = recordAnswer(store, 'rental', 'yes');
    expect(stale).toMatchObject({ ok: false });
    expect((stale as { error: string }).error).toContain('laundry');
    expect(recordAnswer(store, 'laundry', '   ').ok).toBe(false);
    expect(onDisk().pending?.question_id).toBe('laundry');

    recordAnswer(store, 'laundry', 'weekly');
    expect(await answered).toBe('weekly');

    // Already on record, so the refusal says so rather than "nothing is waiting".
    const again = recordAnswer(store, 'laundry', 'again');
    expect(again.ok).toBe(false);
    expect((again as { error: string }).error).toContain('already been answered');
  });

  it('holds a second question until the first is answered', async () => {
    const { store, asker } = started();
    const first = asker.ask(question('one'));
    const second = asker.ask(question('two'));
    await until('one to be pending', () => onDisk().pending?.question_id === 'one');

    recordAnswer(store, 'one', 'a');
    expect(await first).toBe('a');
    await until('two to be pending', () => onDisk().pending?.question_id === 'two');
    expect(onDisk().status).toBe('awaiting_answer');

    recordAnswer(store, 'two', 'b');
    expect(await second).toBe('b');
  });

  it('is an Asker: ask_user records the answer it resolves with', async () => {
    const { store, asker } = started();
    const asked = askUser(store, TRIP_ID, question('laundry'), asker.ask, 'L5');
    await until('laundry to be pending', () => onDisk().pending?.question_id === 'laundry');
    recordAnswer(store, 'laundry', 'Every week at the hostel.');

    const result = await asked;
    expect(result).toMatchObject({ ok: true, answer: 'Every week at the hostel.' });
    expect(store.get<Question>(questionKey(TRIP_ID, 'laundry'))).toMatchObject({
      status: 'answered',
      answer: 'Every week at the hostel.',
    });
  });

  it('takes an answer written before the question was put, without waiting', async () => {
    // What a run that died while a question was up leaves behind: the answer on
    // disk, nobody left to consume it. The next run over the trip finds it.
    const { store, asker } = started();
    recordAnswerDirect(store, 'laundry', 'weekly');
    expect(await asker.ask(question('laundry'))).toBe('weekly');
    expect(onDisk().status).toBe('running');
  });
});

/** An answer filed with no pending question, the way a previous run would have left one. */
function recordAnswerDirect(store: TripStore, id: string, answer: string): void {
  store.put(
    questionKey(store.tripId, id),
    { question_id: id, asked: `What about ${id}?`, status: 'answered', answer, asked_at: new Date().toISOString() },
    'test',
  );
  store.flush();
}

describe('a run as a background job', () => {
  const outcome = (narrative: string) => ({ l5: { narrative } }) as RunOutcome;

  // Deliberately not one of the three the form files. Those never reach the
  // asker any more, which the next test is about.
  it('shows the stage and the pending question to a reader that starts cold', async () => {
    const run = async (opts: RunOptions) => {
      opts.onStage?.('L1');
      const hours = await opts.asker(question('work-hours', false));
      opts.onStage?.('L5');
      return outcome(`Planned for ${hours}.`);
    };

    expect(startRun(TRIP_ID, 'Six weeks in France.', { stateDir, run, elicited: ELICITED })).toEqual({
      ok: true,
      tripId: TRIP_ID,
    });
    await until('the question to be pending', () => onDisk().status === 'awaiting_answer');

    expect(onDisk()).toMatchObject({
      status: 'awaiting_answer',
      stage: 'L1',
      pending: { question_id: 'work-hours' },
    });
    expect(readTrip(TRIP_ID, stateDir)).toMatchObject({ status: 'awaiting_answer', plan: null });

    expect(postAnswer(TRIP_ID, 'work-hours', '09:00-17:00 local')).toEqual({ ok: true });
    await until('the run to finish', () => onDisk().status === 'done');

    expect(onDisk()).toMatchObject({
      status: 'done',
      stage: null,
      pending: null,
      narrative: 'Planned for 09:00-17:00 local.',
    });
    // The job is gone, so the view is now read from disk alone.
    expect(readTrip(TRIP_ID, stateDir)?.status).toBe('done');
    expect(postAnswer(TRIP_ID, 'work-hours', 'again').ok).toBe(false);
  });

  it('files the elicited answers before the pipeline starts', async () => {
    let askedDuringRun = 0;
    const run = async (opts: RunOptions): Promise<RunOutcome> => {
      // What L1 does on its first turn. Every one is already on record, so
      // ask_user returns the answer and never reaches the asker.
      for (const r of REQUIRED_ELICITATIONS) {
        const result = await askUser(
          opts.store!,
          TRIP_ID,
          { ...question(r.id, false), question: r.question },
          async () => {
            askedDuringRun += 1;
            return 'should not be reached';
          },
        );
        expect(result.answer).toBe(`answer to ${r.id}`);
      }
      return outcome('done');
    };

    expect(
      startRun(TRIP_ID, 'Six weeks in France.', { stateDir, run, elicited: ELICITED }),
    ).toMatchObject({ ok: true });
    await until('the run to finish', () => onDisk().status === 'done');
    expect(askedDuringRun).toBe(0);

    // On disk, under the ids write_itinerary checks, with the question as the
    // form put it.
    const fresh = new TripStore(TRIP_ID, stateDir);
    for (const r of REQUIRED_ELICITATIONS) {
      expect(fresh.get<Question>(questionKey(TRIP_ID, r.id))).toMatchObject({
        status: 'answered',
        answer: `answer to ${r.id}`,
        asked: r.question,
      });
    }
  });

  it('refuses to start without the three answers, and writes nothing', () => {
    const run = async () => outcome('');
    const short = { ...ELICITED, 'laundry-preference': '   ' };
    const refused = startRun(TRIP_ID, 'Six weeks in France.', { stateDir, run, elicited: short });
    expect(refused.ok).toBe(false);
    expect((refused as { error: string }).error).toContain('laundry');

    // Nothing on disk, so the corrected submission is not refused as a duplicate.
    expect(listTrips(stateDir)).toEqual([]);
    expect(startRun(TRIP_ID, 'Six weeks in France.', { stateDir, run, elicited: ELICITED }).ok).toBe(
      true,
    );
  });

  it('records why a run failed, and where', async () => {
    const run = async (opts: RunOptions): Promise<RunOutcome> => {
      opts.onStage?.('L2');
      throw new Error('L2 ended with subtype "error_max_turns".');
    };
    startRun(TRIP_ID, 'Six weeks in France.', { stateDir, run, elicited: ELICITED });
    await until('the run to fail', () => onDisk().status === 'failed');

    expect(onDisk()).toMatchObject({
      status: 'failed',
      stage: 'L2',
      error: 'L2 ended with subtype "error_max_turns".',
    });
  });

  it('will not extract a second itinerary over one that exists, but will resume', async () => {
    // The guard is the itinerary, not the state file. META, LEG and DAY are
    // write-once, so a second extraction would keep the first one's legs and
    // pay for research again on top of them -- whereas a queued or parked trip
    // has a state file and nothing to protect.
    const run = async (opts: RunOptions): Promise<RunOutcome> => {
      opts.store!.put(metaKey(TRIP_ID), { trip_id: TRIP_ID, name: 'France' }, 'L1');
      opts.store!.flush();
      return outcome('');
    };
    const opts = { stateDir, run, elicited: ELICITED };
    startRun(TRIP_ID, 'Six weeks in France.', opts);
    await until('the itinerary to be written', () => onDisk().status === 'done');

    const again = startRun(TRIP_ID, 'Six weeks in France.', opts);
    expect(again.ok).toBe(false);
    expect((again as { error: string }).error).toContain('already has an itinerary');
    // The same trip picked up deliberately is the one case that is allowed.
    expect(startRun(TRIP_ID, 'Six weeks in France.', { ...opts, resume: true }).ok).toBe(true);

    expect(startRun('../escape', 'text', opts).ok).toBe(false);
    expect(startRun('empty', '   ', opts).ok).toBe(false);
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
  it('keeps the name readable and puts random bytes on the end', () => {
    expect(tripIdFrom('France, Winter!', 'ignored', () => 'a1b2c3d4')).toBe(
      'france-winter-a1b2c3d4',
    );
  });

  it('falls back to the first line, then to "trip"', () => {
    expect(tripIdFrom('', '\n  Six weeks in France #1\nmore', () => 'cafe0000')).toBe(
      'six-weeks-in-france-1-cafe0000',
    );
    expect(tripIdFrom('', '???', () => 'cafe0000')).toBe('trip-cafe0000');
  });

  it('is unguessable, and gives two trips for the same name', () => {
    const a = tripIdFrom('Paris trip', '');
    const b = tripIdFrom('Paris trip', '');
    expect(a).not.toBe(b);
    // The slug alone was something a stranger could type.
    expect(a).toMatch(/^paris-trip-[0-9a-f]{8}$/);
  });

  it('stays inside what a trip id allows, however long the name', () => {
    const id = tripIdFrom('x'.repeat(200), '');
    expect(id.length).toBeLessThanOrEqual(64);
    expect(/^[a-z0-9][a-z0-9-]{0,63}$/.test(id)).toBe(true);
  });
});

describe('published plans are isolated from visitor trips', () => {
  let publishedDir: string;
  beforeEach(() => {
    publishedDir = mkdtempSync(join(tmpdir(), 'published-'));
    // A plan as the CLI leaves one: META and nothing a web run wrote.
    writeFileSync(
      join(publishedDir, 'trip-mount-baker.json'),
      JSON.stringify({
        trip_id: 'trip-mount-baker',
        records: [
          {
            key: 'TRIP#trip-mount-baker#META',
            value: { trip_id: 'trip-mount-baker', name: 'Mount Baker' },
            written_at: '2026-10-01T00:00:00.000Z',
            written_by: 'L1',
          },
        ],
      }),
    );
  });
  afterEach(() => {
    rmSync(publishedDir, { recursive: true, force: true });
  });

  it('lists only the published plans, never a visitor trip', async () => {
    const run = async () => ({ l5: { narrative: '' } }) as RunOutcome;
    startRun('visitor-trip-deadbeef', 'A week in Lisbon.', {
      stateDir,
      publishedDir,
      run,
      elicited: ELICITED,
    });
    await until('the run to finish', () => onDisk('visitor-trip-deadbeef').status === 'done');

    expect(listTrips(stateDir, publishedDir).map((t) => t.trip_id)).toEqual(['trip-mount-baker']);
    // Without the split, one directory and everything in it. A single-user
    // install should still list its own trips.
    expect(listTrips(stateDir).map((t) => t.trip_id)).toEqual(['visitor-trip-deadbeef']);
  });

  it('serves a published plan by URL, and a visitor trip only by its own id', () => {
    expect(readTrip('trip-mount-baker', stateDir, publishedDir)?.name).toBe('Mount Baker');
    expect(readTrip('nobody-else-s-trip', stateDir, publishedDir)).toBeUndefined();
  });

  it('opens published state read-only, so no write can reach it', () => {
    const published = new TripStore('trip-mount-baker', publishedDir, true);
    expect(published.get<{ name: string }>('TRIP#trip-mount-baker#META')?.name).toBe('Mount Baker');
    expect(() => published.put('TRIP#trip-mount-baker#PROFILE', [], 'L3')).toThrow(/read-only/);
    expect(() => published.flush()).toThrow(/read-only/);
    expect(() => published.invalidate('TRIP#trip-mount-baker#PROFILE')).toThrow(/read-only/);
  });

  it('refuses a run on the id of a published plan', () => {
    const run = async () => ({ l5: { narrative: '' } }) as RunOutcome;
    const refused = startRun('trip-mount-baker', 'A week in Lisbon.', {
      stateDir,
      publishedDir,
      run,
      elicited: ELICITED,
    });
    expect(refused.ok).toBe(false);
    expect((refused as { error: string }).error).toContain('already exists');
  });
});
