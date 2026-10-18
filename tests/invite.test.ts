/**
 * Invited visitors: codes, the single run slot, parking, and the spend cap.
 *
 * The load-bearing test here is the first one. Parking works by tearing a run
 * down and starting it again from disk, and the only reason that is not a
 * disaster is that `askUser` short-circuits on a QUESTION record that is
 * already settled -- so the restarted run reaches the same question, finds it
 * answered, and carries on. That is leaned on deliberately, so it is tested
 * directly rather than inferred from a parked run eventually finishing.
 *
 * No stage runs. The pipeline is replaced with a function that asks and writes
 * the way one would, and that honours the abort the way an aborted `query()`
 * would.
 */

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { REQUIRED_ELICITATIONS } from '../src/elicitations.js';
import { stoppedBy } from '../src/stages/limits.js';
import type { RunOptions, RunOutcome } from '../src/orchestrator.js';
import { questionKey, runKey, telemetryKey } from '../src/store/keys.js';
import { TripStore } from '../src/store/store.js';
import { askUser } from '../src/tools/handlers.js';
import type { Question, RunState } from '../src/types.js';
import {
  claimInstance,
  findCode,
  mintCodes,
  mutate,
  positionOf,
  queueEntry,
  readControl,
  releaseInstance,
  settle,
  spend,
} from '../src/web/control.js';
import { startRun } from '../src/web/jobs.js';
import { postAnswer } from '../src/web/jobs.js';
import {
  configureRunner,
  obviouslyTooBig,
  reconcileOnBoot,
  resetRunner,
  resumeAfterAnswer,
  scaleRefusal,
  submit,
  tick,
} from '../src/web/runner.js';

let stateDir: string;
let controlDir: string;

beforeEach(() => {
  stateDir = mkdtempSync(join(tmpdir(), 'invite-state-'));
  controlDir = mkdtempSync(join(tmpdir(), 'invite-control-'));
});
afterEach(() => {
  resetRunner();
  releaseInstance(controlDir);
  rmSync(stateDir, { recursive: true, force: true });
  rmSync(controlDir, { recursive: true, force: true });
});

const ELICITED = Object.fromEntries(REQUIRED_ELICITATIONS.map((r) => [r.id, `answer to ${r.id}`]));

function question(id: string, deferrable = false) {
  return {
    question_id: id,
    question: `What about ${id}?`,
    finding: `Research could not settle ${id}.`,
    what_it_changes: 'How many to carry.',
    deferrable,
  };
}

function runState(tripId: string): RunState | undefined {
  return new TripStore(tripId, stateDir).get<RunState>(runKey(tripId));
}

async function until(what: string, predicate: () => boolean, timeoutMs = 3000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!predicate()) {
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${what}`);
    await new Promise((r) => setTimeout(r, 2));
  }
}

/** Records what a run cost, the way the recorder does, so parking can settle it. */
function recordCost(store: TripStore, costUsd: number, at = new Date().toISOString()): void {
  store.put(
    telemetryKey(store.tripId, at),
    { run_id: at, trip_id: store.tripId, cost_usd: costUsd, stages: [] },
    'run',
  );
  store.flush();
}

/**
 * Ask through the asker the way a stage does, including what a stage does to
 * the error when the run is aborted underneath it.
 *
 * This wrapping is the part the first version of these tests left out, and
 * leaving it out hid a real defect for a whole build: the fake threw the abort
 * reason straight through, so the runner found its own RunStopped at the top of
 * the error and classified the park correctly. A real stage catches the SDK's
 * abort and rethrows `stoppedBy(limits, 'L1')`, which wrapped the reason and
 * lost it -- and a park classified as a failure is deleted from the queue, left
 * at `awaiting_answer`, and cannot be revived by any answer.
 *
 * So the fake wraps too. A test that models the happy shape of an abort tests
 * nothing about aborts.
 */
async function askLikeAStage(
  opts: RunOptions,
  q: Parameters<RunOptions['asker']>[0],
  stage = 'L1',
): Promise<string | null> {
  try {
    return await opts.asker(q);
  } catch (err) {
    if (opts.signal?.aborted) throw stoppedBy({ signal: opts.signal }, stage);
    throw err;
  }
}

/**
 * Wire the runner to a fake pipeline.
 */
function harness(fake: (opts: RunOptions) => Promise<RunOutcome>) {
  const launched: { tripId: string; resume: boolean }[] = [];
  configureRunner({
    stateDir,
    controlDir,
    launch: (request) => {
      launched.push({ tripId: request.tripId, resume: request.resume });
      return startRun(request.tripId, request.tripText, {
        stateDir,
        resume: request.resume,
        signal: request.signal,
        budgetUsd: request.budgetUsd,
        checkScale: request.checkScale,
        onSpend: request.onSpend,
        onEnd: request.onEnd,
        run: fake as unknown as NonNullable<Parameters<typeof startRun>[2]>['run'],
      });
    },
  });
  return launched;
}

const outcome = (narrative = '') =>
  ({ l5: { narrative }, telemetry: { cost_usd: 0 } }) as unknown as RunOutcome;

describe('parking, and the property it rests on', () => {
  it('an answer written for a run that died is picked up, not re-asked', async () => {
    // The mechanism, on its own, with no runner and no queue around it.
    const store = new TripStore('dead-run', stateDir);
    let asked = 0;
    const asker = async () => {
      asked += 1;
      return 'should never be reached';
    };

    // What the first attempt left behind: the question, answered on disk.
    store.put(
      questionKey('dead-run', 'ski-pass'),
      {
        question_id: 'ski-pass',
        asked: 'What about ski-pass?',
        status: 'answered',
        answer: 'The lift pass is included.',
        asked_at: new Date().toISOString(),
      } satisfies Question,
      'web',
    );
    store.flush();

    const result = await askUser(store, 'dead-run', question('ski-pass'), asker, 'L5');
    expect(result).toMatchObject({ ok: true, answer: 'The lift pass is included.' });
    expect(asked).toBe(0);
  });

  it('parks an unanswered run, releases the slot and the reservation, and settles what it spent', async () => {
    const run = async (opts: RunOptions) => {
      opts.onStage?.('L5');
      recordCost(opts.store!, 4.25);
      await askLikeAStage(opts, question('ski-pass'));
      return outcome('finished');
    };
    harness(run);
    const [code] = mintCodes(1, 'test', controlDir);

    expect(
      submit({ code: code!, tripId: 'visitor-a', tripText: 'A week in Lisbon.', elicited: ELICITED }),
    ).toMatchObject({ ok: true });
    await until('the question', () => runState('visitor-a')?.status === 'awaiting_answer');

    // Mid-run: the slot is taken and the envelope is held.
    expect(spend(readControl(controlDir)).reserved_usd).toBeGreaterThan(0);

    // Ten minutes later, with nobody having answered.
    expect(tick(Date.now() + 11 * 60_000, 10 * 60_000)).toBe('parked');
    await until('the park to settle', () => runState('visitor-a')?.status === 'parked');

    const state = readControl(controlDir);
    expect(queueEntry(state, 'visitor-a')?.status).toBe('parked');
    // The reservation is gone, and what it actually spent is not.
    expect(spend(state).reserved_usd).toBe(0);
    expect(spend(state).settled_usd).toBeCloseTo(4.25, 2);
    // The question is still on the page. Parking is not failing.
    expect(runState('visitor-a')?.pending?.question_id).toBe('ski-pass');
    expect(runState('visitor-a')?.note).toContain('Answer below');
  });

  it('resumes from stored state when the answer arrives, and does not re-ask', async () => {
    let attempts = 0;
    const seen: (string | null)[] = [];
    const run = async (opts: RunOptions) => {
      attempts += 1;
      opts.onStage?.('L5');
      recordCost(opts.store!, 4.25);
      // Goes through askUser, so the short-circuit is in the path under test
      // rather than mocked around.
      const r = await askUser(
        opts.store!,
        'visitor-a',
        question('ski-pass'),
        (q) => askLikeAStage(opts, q, 'L5'),
        'L5',
      );
      seen.push(r.answer ?? null);
      return outcome('finished');
    };
    const launched = harness(run);
    const [code] = mintCodes(1, 'test', controlDir);
    submit({ code: code!, tripId: 'visitor-a', tripText: 'A week in Lisbon.', elicited: ELICITED });
    await until('the question', () => runState('visitor-a')?.status === 'awaiting_answer');

    tick(Date.now() + 11 * 60_000, 10 * 60_000);
    await until('the park', () => runState('visitor-a')?.status === 'parked');
    expect(attempts).toBe(1);

    // The visitor comes back and answers. The run is not in the process any
    // more, so this writes to disk and re-queues the trip.
    expect(postAnswer('visitor-a', 'ski-pass', 'The lift pass is included.', stateDir)).toEqual({
      ok: true,
    });
    expect(resumeAfterAnswer('visitor-a')).toEqual({ ok: true });

    await until('the resumed run to finish', () => runState('visitor-a')?.status === 'done');
    expect(attempts).toBe(2);
    // Started again, and told it was a resume.
    expect(launched.map((l) => l.resume)).toEqual([false, true]);
    // The second attempt never put the question: it found it answered.
    expect(seen).toEqual(['The lift pass is included.']);
    expect(runState('visitor-a')?.pending).toBeNull();
  });

  it('stays parked and says so when the budget is spent by the time the answer arrives', async () => {
    const run = async (opts: RunOptions) => {
      opts.onStage?.('L5');
      recordCost(opts.store!, 4);
      await askLikeAStage(opts, question('ski-pass'));
      return outcome();
    };
    harness(run);
    const [code] = mintCodes(1, 'test', controlDir);
    submit({ code: code!, tripId: 'visitor-a', tripText: 'A week in Lisbon.', elicited: ELICITED });
    await until('the question', () => runState('visitor-a')?.status === 'awaiting_answer');
    tick(Date.now() + 11 * 60_000, 10 * 60_000);
    await until('the park', () => runState('visitor-a')?.status === 'parked');

    // The operator's budget goes while it is parked.
    const store = new TripStore('visitor-a', stateDir);
    recordCost(store, 59.5, '2026-01-01T00:00:00.000Z');
    // Settle it the way a finished run would, so the ledger sees the spend.
    mutate((s) => settle(s, 'visitor-a', 59.5), controlDir);

    postAnswer('visitor-a', 'ski-pass', 'included', stateDir);
    const resumed = resumeAfterAnswer('visitor-a');
    expect(resumed.ok).toBe(false);
    expect((resumed as { error: string }).error).toContain('demo budget is spent');

    expect(runState('visitor-a')?.status).toBe('parked');
    expect(runState('visitor-a')?.note).toContain('Your answer is saved');
    // The answer is kept, so raising the budget is all it takes.
    expect(
      new TripStore('visitor-a', stateDir).get<Question>(questionKey('visitor-a', 'ski-pass')),
    ).toMatchObject({ status: 'answered', answer: 'included' });
  });

  it('abandons a run past its wall clock, whatever it is doing', async () => {
    const run = async (opts: RunOptions) => {
      opts.onStage?.('L2');
      recordCost(opts.store!, 9);
      await new Promise((r) => setTimeout(r, 50));
      if (opts.signal?.aborted) throw stoppedBy({ signal: opts.signal }, 'L2');
      return outcome();
    };
    harness(run);
    const [code] = mintCodes(1, 'test', controlDir);
    submit({ code: code!, tripId: 'visitor-a', tripText: 'A week in Lisbon.', elicited: ELICITED });
    await until('the run to start', () => runState('visitor-a')?.status === 'running');

    expect(tick(Date.now() + 61 * 60_000, 10 * 60_000, 60 * 60_000)).toBe('abandoned');
    await until('the run to end', () => (runState('visitor-a')?.error ?? '').length > 0);

    const state = readControl(controlDir);
    // Abandoned is over: out of the queue, not parked, and what it spent settled.
    expect(queueEntry(state, 'visitor-a')).toBeUndefined();
    expect(spend(state).reserved_usd).toBe(0);
    expect(spend(state).settled_usd).toBeCloseTo(9, 2);
    expect(runState('visitor-a')?.error).toContain('60-minute limit');

    // Its own terminal state, and the page must not describe it as a crash.
    // An abandoned run that stayed at `running` read as `interrupted`, whose
    // copy asserted the server had stopped -- which it had not.
    expect(runState('visitor-a')?.status).toBe('abandoned');
    expect(runState('visitor-a')?.note).toContain('60-minute limit');
    expect(runState('visitor-a')?.note?.toLowerCase()).not.toContain('server stopped');
  });

  it('gives a failed run a terminal status rather than leaving it looking interrupted', async () => {
    const run = async (opts: RunOptions): Promise<RunOutcome> => {
      opts.onStage?.('L3');
      recordCost(opts.store!, 2);
      throw new Error('L3 ended with subtype "error_max_turns".');
    };
    harness(run);
    const [code] = mintCodes(1, 'test', controlDir);
    submit({ code: code!, tripId: 'visitor-a', tripText: 'Lisbon.', elicited: ELICITED });
    await until('the run to end', () => runState('visitor-a')?.status === 'failed');

    const state = runState('visitor-a')!;
    expect(state.error).toContain('error_max_turns');
    expect(state.note?.toLowerCase()).not.toContain('server stopped');
    // Terminal, so the view reports what happened rather than inferring that
    // nothing is behind an in-progress run.
    expect(['running', 'awaiting_answer']).not.toContain(state.status);
  });
});

describe('codes', () => {
  it('is consumed when the run starts, not when the trip is submitted', async () => {
    let release: (() => void) | undefined;
    const run = async () => {
      await new Promise<void>((r) => {
        release = r;
      });
      return outcome();
    };
    harness(run);
    const [first, second] = mintCodes(2, 'test', controlDir);

    submit({ code: first!, tripId: 'visitor-a', tripText: 'Lisbon.', elicited: ELICITED });
    await until('the run to start', () => runState('visitor-a')?.status === 'running');
    expect(findCode(readControl(controlDir), first!)?.consumed_at).toBeDefined();

    // The second visitor queues behind the first; their code is claimed but
    // not yet burned, because their run has not started.
    submit({ code: second!, tripId: 'visitor-b', tripText: 'Porto.', elicited: ELICITED });
    const state = readControl(controlDir);
    expect(findCode(state, second!)?.claimed_by).toBe('visitor-b');
    expect(findCode(state, second!)?.consumed_at).toBeUndefined();
    expect(positionOf(state, 'visitor-b')).toBe(1);
    expect(runState('visitor-b')?.status).toBe('queued');

    release?.();
    await until('the second run to start', () => runState('visitor-b')?.status !== 'queued');
  });

  it('refuses a code that is unknown, used, or already waiting on a run', async () => {
    harness(async () => outcome());
    const [code] = mintCodes(1, 'test', controlDir);

    expect(
      submit({ code: 'not-a-real-code', tripId: 'x', tripText: 'Lisbon.', elicited: ELICITED }),
    ).toMatchObject({ ok: false, status: 403 });

    submit({ code: code!, tripId: 'visitor-a', tripText: 'Lisbon.', elicited: ELICITED });
    await until('the run to finish', () => runState('visitor-a')?.status === 'done');

    expect(
      submit({ code: code!, tripId: 'visitor-b', tripText: 'Porto.', elicited: ELICITED }),
    ).toMatchObject({ ok: false, status: 403 });
  });

  it('leaves a queued code unburned when a restart takes the run away', async () => {
    let release: (() => void) | undefined;
    harness(async () => {
      await new Promise<void>((r) => {
        release = r;
      });
      return outcome();
    });
    const [first, second] = mintCodes(2, 'test', controlDir);
    submit({ code: first!, tripId: 'visitor-a', tripText: 'Lisbon.', elicited: ELICITED });
    await until('the run to start', () => runState('visitor-a')?.status === 'running');
    submit({ code: second!, tripId: 'visitor-b', tripText: 'Porto.', elicited: ELICITED });

    // The container goes away and comes back.
    resetRunner();
    harness(async () => outcome());
    const parked = reconcileOnBoot();

    const state = readControl(controlDir);
    // The one that was running is parked, and its code stays burned: it ran.
    expect(parked).toEqual(['visitor-a']);
    expect(findCode(state, first!)?.consumed_at).toBeDefined();
    expect(runState('visitor-a')?.status).toBe('parked');
    // The one that never started keeps its code and its go.
    expect(findCode(state, second!)?.consumed_at).toBeUndefined();
    expect(findCode(state, second!)?.claimed_by).toBeUndefined();
    expect(queueEntry(state, 'visitor-b')).toBeUndefined();
    expect(spend(state).reserved_usd).toBe(0);
    release?.();
  });
});

describe('the spend cap', () => {
  it('refuses a submission once the remaining budget cannot cover a run', () => {
    harness(async () => outcome());
    const [code] = mintCodes(1, 'test', controlDir);
    // Spend almost all of it.
    recordCost(new TripStore('earlier', stateDir), 55);
    mutate((s) => settle(s, 'earlier', 55), controlDir);

    const refused = submit({
      code: code!,
      tripId: 'visitor-a',
      tripText: 'Lisbon.',
      elicited: ELICITED,
    });
    expect(refused).toMatchObject({ ok: false, status: 503 });
    expect((refused as { error: string }).error).toContain('demo budget is spent');
    // The code was not claimed by a run that never happened.
    expect(findCode(readControl(controlDir), code!)?.claimed_by).toBeUndefined();
  });
});

describe('trip size', () => {
  it('refuses after L1, where the legs are known, and before L2', () => {
    expect(scaleRefusal({ legs: 2, days: 10 })).toBeNull();
    expect(scaleRefusal({ legs: 9, days: 10 })).toContain('9 legs');
    expect(scaleRefusal({ legs: 9, days: 10 })).toContain('twice per leg');
    expect(scaleRefusal({ legs: 2, days: 90 })).toContain('90 days');
  });

  it('catches the obvious case off the text, before L1 is paid for', () => {
    expect(obviouslyTooBig('Six weeks in France, mostly Annecy.')).toBeNull();
    expect(obviouslyTooBig('I am going away for 6 months.')).toContain('6 months');
    expect(obviouslyTooBig('A 1 month trip')).toBeNull();
  });
});

describe('one instance', () => {
  it('refuses to start when another instance is alive, and names the override', () => {
    expect(claimInstance(controlDir)).not.toBeNull();
    releaseInstance(controlDir);

    // A live-looking instance left by somebody else.
    mutate((s) => {
      s.instance = {
        id: 'someone-else',
        pid: 999,
        started_at: new Date().toISOString(),
        heartbeat_at: new Date().toISOString(),
      };
    }, controlDir);

    expect(() => claimInstance(controlDir)).toThrow(/one replica/);
    expect(() => claimInstance(controlDir)).toThrow(/CONTROL_TAKEOVER/);
  });

  it('takes over from an instance whose heartbeat has gone stale', () => {
    mutate((s) => {
      s.instance = {
        id: 'long-gone',
        pid: 999,
        started_at: new Date(Date.now() - 600_000).toISOString(),
        heartbeat_at: new Date(Date.now() - 300_000).toISOString(),
      };
    }, controlDir);

    expect(claimInstance(controlDir)?.pid).toBe(process.pid);
  });
});

describe('a plan the budget cut short says so', () => {
  it('records which stage was truncated, loudly, on a run that otherwise looks finished', async () => {
    // What a stage sees when the envelope, not its own ceiling, is the cap.
    const run = async (opts: RunOptions) => {
      opts.onStage?.('L2');
      recordCost(opts.store!, 3);
      // The orchestrator calls this through budgetFor; here it is called
      // directly, because the point under test is what reaches the run record.
      (opts as unknown as { onBudgetBound?: () => void }).onBudgetBound?.();
      return { ...outcome('done'), truncated: ['L2'] } as unknown as RunOutcome;
    };
    harness(run);
    const [code] = mintCodes(1, 'test', controlDir);
    submit({ code: code!, tripId: 'visitor-a', tripText: 'Lisbon.', elicited: ELICITED });
    await until('the run to finish', () => runState('visitor-a')?.status === 'done');

    const state = runState('visitor-a')!;
    expect(state.truncated).toContain('L2');
    expect(state.truncated).toContain('spending limit');
    // It is not allowed to read as finished.
    expect(state.note).toBe('Finished, but short.');
  });

  it('says a stopped run is incomplete rather than short', async () => {
    const run = async (opts: RunOptions): Promise<RunOutcome> => {
      opts.onStage?.('L3');
      recordCost(opts.store!, 20);
      const err = new Error("the run's budget of $20.00 is spent ($20.00 used); stopping before L3");
      err.name = 'BudgetSpent';
      (err as Error & { truncated?: string[] }).truncated = ['L3'];
      throw err;
    };
    harness(run);
    const [code] = mintCodes(1, 'test', controlDir);
    submit({ code: code!, tripId: 'visitor-a', tripText: 'Lisbon.', elicited: ELICITED });
    await until('the run to end', () => (runState('visitor-a')?.error ?? '').length > 0);

    expect(runState('visitor-a')?.truncated).toContain('incomplete');
    expect(runState('visitor-a')?.truncated).toContain('L3');
    // Settled at what it actually spent, so the cap stays honest.
    expect(spend(readControl(controlDir)).settled_usd).toBeCloseTo(20, 2);
  });
});

describe('the ledger does not undercount a run that never returns', () => {
  it('charges spend reported while running, even when the stage reports $0 on abort', async () => {
    // The shape of the real defect. An aborted query() emits no result
    // message, so the stage's own total is $0 for work that really happened --
    // the first live park recorded exactly that. What stands instead is what
    // was reported as it landed.
    const run = async (opts: RunOptions) => {
      opts.onStage?.('L2');
      opts.onSpend?.({ measuredUsd: 6.4, unmeasuredBoundUsd: 2 });
      // Deliberately no telemetry record: this is the kill case, where the
      // recorder never got to write one.
      await askLikeAStage(opts, question('ski-pass'), 'L2');
      return outcome();
    };
    harness(run);
    const [code] = mintCodes(1, 'test', controlDir);
    submit({ code: code!, tripId: 'visitor-a', tripText: 'Lisbon.', elicited: ELICITED });
    await until('the question', () => runState('visitor-a')?.status === 'awaiting_answer');

    // Mid-run the ledger already knows, and the reservation has shrunk to
    // match, so the envelope is counted once rather than twice.
    const mid = spend(readControl(controlDir));
    expect(mid.settled_usd).toBeCloseTo(6.4, 2);
    expect(mid.committed_usd).toBeCloseTo(20, 2);

    tick(Date.now() + 11 * 60_000, 10 * 60_000);
    await until('the park', () => runState('visitor-a')?.status === 'parked');

    const after = spend(readControl(controlDir));
    expect(after.settled_usd).toBeCloseTo(6.4, 2);
    // The call that was in flight reported nothing. That is not zero.
    expect(after.unmeasured_usd).toBeCloseTo(2, 2);
    expect(after.reserved_usd).toBe(0);
    expect(after.remaining_usd).toBeCloseTo(60 - 8.4, 2);
  });

  it('settles a run the process never finished, on the next boot', async () => {
    const run = async (opts: RunOptions) => {
      opts.onStage?.('L2');
      opts.onSpend?.({ measuredUsd: 5, unmeasuredBoundUsd: 2 });
      recordCost(opts.store!, 5);
      // Never returns: the process is about to go.
      await new Promise(() => {});
      return outcome();
    };
    harness(run);
    const [code] = mintCodes(1, 'test', controlDir);
    submit({ code: code!, tripId: 'visitor-a', tripText: 'Lisbon.', elicited: ELICITED });
    await until('the spend to land', () => spend(readControl(controlDir)).settled_usd > 0);

    // The container goes away mid-run: no onEnd, no settle.
    resetRunner();
    harness(async () => outcome());
    expect(reconcileOnBoot()).toContain('visitor-a');

    const after = spend(readControl(controlDir));
    // Released, but not for free. This is the undercount the whole mechanism
    // exists to stop: a redeploy is the same event as a kill.
    expect(after.reserved_usd).toBe(0);
    expect(after.settled_usd).toBeCloseTo(5, 2);
    expect(after.remaining_usd).toBeLessThan(60);
  });

  it('revives a trip whose queue entry was lost but whose run record says it was going', async () => {
    // A distinct trip id: the test above leaves a run that never resolves, so
    // its entry in the jobs map is still live and would refuse a second run on
    // the same id. That is correct behaviour, not a leak -- the run really is
    // still going.
    //
    // What the misfiled park left behind: RUN still awaiting_answer, queue
    // empty, code consumed. The owner has spent their code and can reach
    // nothing, so boot puts it back as parked.
    const run = async (opts: RunOptions) => {
      opts.onStage?.('L1');
      await askLikeAStage(opts, question('start-date'), 'L1');
      return outcome();
    };
    harness(run);
    const [code] = mintCodes(1, 'test', controlDir);
    submit({ code: code!, tripId: 'visitor-orphan', tripText: 'Lisbon.', elicited: ELICITED });
    await until('the question', () => runState('visitor-orphan')?.status === 'awaiting_answer');

    // Forge the damage: drop the queue entry, leave the RUN record alone.
    mutate((state) => {
      state.queue = [];
    }, controlDir);
    resetRunner();
    harness(run);

    expect(reconcileOnBoot()).toContain('visitor-orphan');
    expect(queueEntry(readControl(controlDir), 'visitor-orphan')?.status).toBe('parked');
    expect(runState('visitor-orphan')?.status).toBe('parked');
    // And it can now be answered and resumed, which is what was impossible.
    expect(postAnswer('visitor-orphan', 'start-date', '2027-03-08', stateDir)).toEqual({ ok: true });
    expect(resumeAfterAnswer('visitor-orphan')).toEqual({ ok: true });
  });
});
