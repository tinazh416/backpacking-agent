/**
 * One run at a time, on somebody else's money.
 *
 * The only thing that starts a gated run. It owns the single run slot, the
 * reservation against the demo budget, and the two clocks: the idle one that
 * parks a run nobody is answering, and the wall-clock one that abandons a run
 * whatever it is doing.
 *
 * ## Parking, and why it is not failing
 *
 * A visitor who closes the tab on a question used to hold the only slot until
 * the server stopped. Now a run idle past PARK_AFTER_MS gives the slot back and
 * the reservation with it, and nothing else about it changes: trip state stays
 * on disk, the question stays pending, the URL still shows it. Answering
 * re-queues the trip and the run restarts from what is on disk.
 *
 * It restarts rather than continues, and that is why the answer path had to
 * become a record first. `askUser` short-circuits on a QUESTION record that is
 * already settled, so the restarted run reaches the same question, finds it
 * answered, and carries straight on. Nothing is re-asked and nothing had to
 * survive in memory. The same mechanism recovers a run the container killed,
 * which is why it is leaned on deliberately here rather than noticed to work.
 *
 * ## The budget interaction, which matters more than the clock
 *
 * A parked run **releases its reservation and settles what it spent**, then
 * re-reserves when it resumes. A parked run that kept its envelope would hold a
 * third of the cap on one closed tab and the demo would stop working with
 * nothing visibly broken. If the cap is spent when the answer arrives, the run
 * stays parked and says so rather than starting something it cannot finish.
 */

import { REQUIRED_ELICITATIONS } from '../elicitations.js';
import { causeOf } from '../stages/limits.js';
import { existsSync, readdirSync } from 'node:fs';
import { telemetryPrefix } from '../store/keys.js';
import { TripStore } from '../store/store.js';
import type { RunTelemetry } from '../types.js';
import { writeAnswer } from './asker.js';
import {
  ABANDON_AFTER_MS,
  CONTROL_DIR,
  accrue,
  MAX_DAYS,
  MAX_LEGS,
  PARK_AFTER_MS,
  RUN_BUDGET_USD,
  active,
  canAfford,
  findCode,
  mutate,
  positionOf,
  queueEntry,
  readControl,
  reserve,
  settle,
  spend,
  waiting,
} from './control.js';
import type { ControlState } from './control.js';
import { readRun, startRunState, updateRun } from './run-state.js';

/** Why a run was stopped, carried on the abort so the end can tell them apart. */
export class RunStopped extends Error {
  constructor(
    readonly kind: 'parked' | 'abandoned' | 'shutdown',
    message: string,
  ) {
    super(message);
    this.name = 'RunStopped';
  }
}

/** What the runner asks jobs.ts to do. Injected, so the two do not import each other. */
export interface LaunchRequest {
  tripId: string;
  tripText: string;
  resume: boolean;
  signal: AbortSignal;
  budgetUsd: number;
  checkScale: (size: { legs: number; days: number }) => string | null;
  /** Money as it lands, so a run that never returns has still been charged for. */
  onSpend: (spend: { measuredUsd: number; unmeasuredBoundUsd: number }) => void;
  onEnd: (outcome: { error?: unknown; costUsd: number; unmeasuredUsd?: number }) => void;
}

/**
 * Why a run stopped, found by walking the error chain rather than matching the
 * top of it.
 *
 * A stage wraps the abort reason so the message names the stage. That wrapping
 * used to lose the RunStopped, and the effect was not a worse message: a parked
 * run was classified as a failure, deleted from the queue, and left at
 * `awaiting_answer` with nothing able to bring it back. The first real park
 * found it; the tests did not, because the fake pipeline threw the abort reason
 * straight through and never modelled a stage translating it.
 */
export function stopReasonOf(err: unknown): RunStopped | undefined {
  return causeOf(err, (e): e is RunStopped => e instanceof RunStopped);
}

export type Launcher = (request: LaunchRequest) => { ok: true } | { ok: false; error: string };

export interface RunnerContext {
  launch: Launcher;
  stateDir?: string;
  controlDir?: string;
}

export interface SubmitRequest {
  code: string;
  tripId: string;
  tripText: string;
  elicited: Record<string, string>;
}

export type SubmitResult =
  | { ok: true; tripId: string; position: number | null }
  | { ok: false; error: string; status: number };

// ---------------------------------------------------------------------------
// Size
// ---------------------------------------------------------------------------

/**
 * What this deployment is willing to plan, as a refusal or null.
 *
 * The cap is on the trip rather than on the bill because cost is dominated by
 * L2's fan-out, which is two research calls per leg. Legs are the lever; days
 * are the sanity check behind them.
 */
export function scaleRefusal(size: { legs: number; days: number }): string | null {
  if (size.legs > MAX_LEGS) {
    return `This trip has ${size.legs} legs and the demo plans up to ${MAX_LEGS}. Research runs twice per leg, so legs are what it costs. Try a shorter stretch of the trip.`;
  }
  if (size.days > MAX_DAYS) {
    return `This trip is ${size.days} days and the demo plans up to ${MAX_DAYS}. Try a shorter stretch of it.`;
  }
  return null;
}

/**
 * A refusal read off the text, before L1 has been paid for.
 *
 * Deliberately crude and deliberately generous: the real check is after L1,
 * where the legs are actually known. This only catches the submission that
 * announces itself, so the obvious case costs nothing instead of a dollar.
 */
export function obviouslyTooBig(tripText: string): string | null {
  const months = /\b(\d{1,2})\s*months?\b/i.exec(tripText);
  if (months && Number(months[1]) >= 2) {
    return `This reads as ${months[1]} months, and the demo plans up to ${MAX_DAYS} days. Try a shorter stretch of it.`;
  }
  return null;
}

// ---------------------------------------------------------------------------
// Process-local: the live run, the ticker, and how to start the next one
// ---------------------------------------------------------------------------

interface Live {
  tripId: string;
  controller: AbortController;
  /** First start, not this attempt: the wall-clock cap survives parking. */
  startedMs: number;
}

// On globalThis so a dev-server reload does not strand a run in flight.
const registry = globalThis as {
  __packingRunner?: { live?: Live; timer?: NodeJS.Timeout; ctx?: RunnerContext };
};
const self = (registry.__packingRunner ??= {});

function ctx(): RunnerContext {
  if (!self.ctx) throw new Error('The runner has no context. configureRunner() is called at boot.');
  return self.ctx;
}

export function configureRunner(context: RunnerContext): void {
  self.ctx = context;
}

function dirOf(): string | undefined {
  return self.ctx?.controlDir ?? CONTROL_DIR;
}

/**
 * What this trip has cost across every recorded run of it.
 *
 * Telemetry is append-only and one record per run, and the recorder writes it
 * on the failure path too -- so a run that was aborted mid-stage has already
 * recorded what it spent by the time this is read. That is the only durable
 * source for a partial spend, and settling from anywhere else would be
 * settling from a number nobody kept.
 */
export function costSoFar(store: TripStore): number {
  return store
    .list<RunTelemetry>(telemetryPrefix(store.tripId))
    .reduce((n, r) => n + r.cost_usd, 0);
}

// ---------------------------------------------------------------------------
// Submitting
// ---------------------------------------------------------------------------

export function submit(request: SubmitRequest): SubmitResult {
  const dir = dirOf();
  if (dir === undefined) {
    return { ok: false, error: 'This deployment does not take submissions.', status: 403 };
  }

  const tooBig = obviouslyTooBig(request.tripText);
  if (tooBig) return { ok: false, error: tooBig, status: 400 };

  // One transition: check the code, claim it, take a place in the queue. Split
  // across two writes and two visitors could claim the same code.
  const claimed = mutate<SubmitResult>((state) => {
    const record = findCode(state, request.code);
    if (!record) return { ok: false, error: 'That invite code is not one of mine.', status: 403 };
    if (record.consumed_at) {
      return {
        ok: false,
        error: 'That invite code has already been used. Each one starts one run.',
        status: 403,
      };
    }
    if (record.claimed_by && record.claimed_by !== request.tripId) {
      return { ok: false, error: 'That invite code is already waiting on a run.', status: 409 };
    }
    // Checked here as well as immediately before the run starts. Queueing
    // behind a spent budget is a worse experience than being told now; the
    // check at start is the authoritative one.
    if (!canAfford(state)) {
      return { ok: false, error: budgetSpentMessage(state), status: 503 };
    }

    record.claimed_by = request.tripId;
    record.claimed_at = new Date().toISOString();
    state.queue.push({
      trip_id: request.tripId,
      status: 'waiting',
      code_hash: record.hash,
      submitted_at: new Date().toISOString(),
    });
    return { ok: true, tripId: request.tripId, position: positionOf(state, request.tripId) };
  }, dir);

  if (!claimed.ok) return claimed;

  // The trip exists from the moment it is queued, so the URL works straight
  // away and someone watching sees their place rather than a 404.
  const store = new TripStore(request.tripId, ctx().stateDir);
  startRunState(store);
  updateRun(store, {
    status: 'queued',
    // Kept on the RUN record so a resumed run has the description without the
    // request that carried it. L1 short-circuits on an existing itinerary, but
    // a run parked before L1 finished has no itinerary to short-circuit on.
    trip_text: request.tripText,
    note: positionNote(claimed.position),
  });
  for (const r of REQUIRED_ELICITATIONS) {
    const answer = (request.elicited[r.id] ?? '').trim();
    if (answer.length === 0) continue;
    writeAnswer(
      store,
      { question_id: r.id, question: r.question, finding: r.finding, what_it_changes: r.whatItChanges },
      answer,
      'web-form',
    );
  }

  pump();
  return claimed;
}

function budgetSpentMessage(state: ControlState): string {
  const s = spend(state);
  return `The demo budget is spent: $${s.settled_usd.toFixed(2)} of $${s.cap_usd.toFixed(2)} used. No further runs can start.`;
}

export function positionNote(position: number | null): string {
  if (position === null || position <= 0) return 'Starting.';
  return position === 1
    ? 'Next in line. One run happens at a time, so this starts when the one ahead of it finishes.'
    : `${position} in line. One run happens at a time.`;
}

// ---------------------------------------------------------------------------
// The slot
// ---------------------------------------------------------------------------

/** Start the head of the queue if the slot is free and the budget allows. */
export function pump(): void {
  const dir = dirOf();
  if (dir === undefined || self.live || !self.ctx) return;

  const next = mutate<{ tripId: string; refusal?: string; startedMs: number; resume: boolean } | null>((state) => {
    if (active(state)) return null;
    const head = waiting(state)[0];
    if (!head) return null;

    if (!canAfford(state)) {
      // Left parked rather than failed: the budget is the operator's to raise,
      // and a refused run that deleted itself could not be resumed if they did.
      return { tripId: head.trip_id, refusal: budgetSpentMessage(state), startedMs: Date.now(), resume: false };
    }

    // Consumed here, at start, not at submit. A queued run the container killed
    // leaves its code unburned, which is the whole reason the two are separate.
    const code = state.codes.find((c) => c.hash === head.code_hash);
    if (code && !code.consumed_at) code.consumed_at = new Date().toISOString();

    // Already started once: this is a second attempt at the same run, after a
    // park or a restart. That is what makes it a resume -- not whether an
    // itinerary happens to exist, because a run parked during L1 has none and
    // is still picking up rather than starting over.
    const resume = head.started_at !== undefined;
    head.status = 'running';
    head.started_at ??= new Date().toISOString();
    reserve(state, head.trip_id, RUN_BUDGET_USD);
    return { tripId: head.trip_id, startedMs: Date.parse(head.started_at), resume };
  }, dir);

  if (!next) return;

  const store = new TripStore(next.tripId, self.ctx.stateDir);
  if (next.refusal) {
    updateRun(store, { status: 'parked', note: next.refusal });
    return;
  }

  const run = readRun(store);
  const resume = next.resume;
  const controller = new AbortController();
  self.live = { tripId: next.tripId, controller, startedMs: next.startedMs };

  updateRun(store, {
    status: 'running',
    note: resume ? 'Picking up from what is saved.' : 'Running.',
  });

  const started = self.ctx.launch({
    tripId: next.tripId,
    tripText: run?.trip_text ?? '',
    resume,
    signal: controller.signal,
    budgetUsd: RUN_BUDGET_USD,
    checkScale: scaleRefusal,
    // Written through on every change. It is the only reason a run killed
    // between here and its return has been paid for.
    onSpend: ({ measuredUsd, unmeasuredBoundUsd }) => {
      try {
        mutate((state) => accrue(state, next.tripId, measuredUsd, unmeasuredBoundUsd), dir);
      } catch {
        // A ledger write that fails must not take the run down. The next
        // report writes the running total again, so one lost write is not a
        // lost dollar.
      }
    },
    onEnd: (outcome) => finish(next.tripId, outcome),
  });

  if (!started.ok) {
    finish(next.tripId, { error: new Error(started.error), costUsd: costSoFar(store) });
    return;
  }
  ensureTicker();
}

// ---------------------------------------------------------------------------
// Ending
// ---------------------------------------------------------------------------

function finish(
  tripId: string,
  outcome: { error?: unknown; costUsd: number; unmeasuredUsd?: number },
): void {
  const dir = dirOf();
  if (dir === undefined || !self.ctx) return;
  if (self.live?.tripId === tripId) self.live = undefined;

  // Unwrapped, not matched at the top. See stopReasonOf.
  const stopped = stopReasonOf(outcome.error);
  const parked = stopped?.kind === 'parked' || stopped?.kind === 'shutdown';

  mutate((state) => {
    const entry = queueEntry(state, tripId);
    if (parked && entry) {
      entry.status = 'parked';
      entry.parked_at = new Date().toISOString();
    } else {
      // Done, failed or abandoned: it is over, and over is not in the queue.
      state.queue = state.queue.filter((q) => q.trip_id !== tripId);
    }
    // Whatever happened, what it spent is spent. Releasing the reservation
    // without settling would hand the same dollars out a second time.
    //
    // An interrupted run keeps its unmeasured bound: the call that was in
    // flight reported no cost, and that is not the same as having cost
    // nothing.
    settle(state, tripId, outcome.costUsd, outcome.error ? (outcome.unmeasuredUsd ?? 0) : 0);
  }, dir);

  // Every ending writes a terminal status. It used to write one only when the
  // run parked, which left an abandoned or failed run sitting at `running` with
  // nothing behind it -- and the page reads that as `interrupted` and says the
  // server stopped. It had not. A status message that lies costs more than a
  // missing one, so there is no path out of here that leaves the old one
  // standing.
  const store = new TripStore(tripId, self.ctx.stateDir);
  if (parked) {
    updateRun(store, {
      status: 'parked',
      note:
        stopped?.kind === 'shutdown'
          ? 'The server stopped while this was running, so it gave up its turn. Nothing was lost — answer below and it picks up from what is saved.'
          : 'Nobody answered for a while, so this gave up its turn to let other runs through. Answer below and it carries on from where it stopped.',
    });
  } else if (stopped?.kind === 'abandoned') {
    // Not a failure: nothing went wrong, it ran out of time. Saying "failed"
    // would send someone looking for a bug that is not there.
    updateRun(store, {
      status: 'abandoned',
      pending: null,
      note: stopped.message,
    });
  } else if (outcome.error) {
    updateRun(store, {
      status: 'failed',
      pending: null,
      note: 'This run stopped because something went wrong.',
    });
  }

  pump();
}

// ---------------------------------------------------------------------------
// The clocks
// ---------------------------------------------------------------------------

const TICK_MS = 15_000;

function ensureTicker(): void {
  if (self.timer || dirOf() === undefined) return;
  self.timer = setInterval(() => {
    try {
      tick();
    } catch {
      // A clock that throws must not take the server with it.
    }
  }, TICK_MS);
  self.timer.unref?.();
}

/**
 * Park a run nobody is answering; abandon one past its wall clock.
 *
 * Both decisions are here rather than on two timers that could disagree about
 * which fired first, and the clocks are arguments so a test can reach ten
 * minutes without waiting for them.
 */
export function tick(
  now = Date.now(),
  parkAfterMs = PARK_AFTER_MS,
  abandonAfterMs = ABANDON_AFTER_MS,
): 'parked' | 'abandoned' | null {
  const live = self.live;
  if (!live || !self.ctx) return null;

  // The wall clock first. A backstop that defers to the gentler rule is not a
  // backstop, so a run past its total cap is abandoned even mid-question.
  if (now - live.startedMs >= abandonAfterMs) {
    live.controller.abort(
      new RunStopped(
        'abandoned',
        `This run passed its ${Math.round(abandonAfterMs / 60_000)}-minute limit and was stopped.`,
      ),
    );
    return 'abandoned';
  }

  const run = readRun(new TripStore(live.tripId, self.ctx.stateDir));
  if (run?.status === 'awaiting_answer' && run.pending) {
    const idleMs = now - Date.parse(run.pending.asked_at);
    if (idleMs >= parkAfterMs) {
      live.controller.abort(
        new RunStopped(
          'parked',
          `No answer for ${Math.round(idleMs / 60_000)} minutes, so the run gave up its turn.`,
        ),
      );
      return 'parked';
    }
  }
  return null;
}

/**
 * An answer arrived for a parked trip: put it back in the queue.
 *
 * The answer is already on disk — that is what recordAnswer does — so there is
 * nothing to carry here. All this decides is whether the run may start again,
 * which is a budget question, not a question about the answer.
 */
export function resumeAfterAnswer(tripId: string): { ok: true } | { ok: false; error: string } {
  const dir = dirOf();
  if (dir === undefined || !self.ctx) return { ok: true };

  const outcome = mutate<{ ok: true; requeued: boolean } | { ok: false; error: string }>((state) => {
    const entry = queueEntry(state, tripId);
    if (!entry || entry.status !== 'parked') return { ok: true, requeued: false };
    if (!canAfford(state)) return { ok: false, error: budgetSpentMessage(state) };
    entry.status = 'waiting';
    delete entry.parked_at;
    return { ok: true, requeued: true };
  }, dir);

  const store = new TripStore(tripId, self.ctx.stateDir);
  if (!outcome.ok) {
    updateRun(store, {
      status: 'parked',
      note: `${outcome.error} Your answer is saved, and the run picks up from it if the budget is raised.`,
    });
    return outcome;
  }
  if (outcome.requeued) {
    const position = positionOf(readControl(dir), tripId);
    updateRun(store, { status: 'queued', note: positionNote(position) });
    pump();
  }
  return { ok: true };
}

// ---------------------------------------------------------------------------
// Boot and shutdown
// ---------------------------------------------------------------------------

/**
 * What a restart leaves behind, made consistent.
 *
 * Nothing is auto-resumed. There is no mid-stage checkpoint, so continuing a
 * run that was halfway through L2 would pay for it twice, and a visitor who has
 * gone would not be there to see it. A run that was running becomes parked —
 * state on disk, question still pending — and an answer brings it back through
 * exactly the path a deliberate park uses.
 */
export function reconcileOnBoot(): string[] {
  const dir = dirOf();
  if (dir === undefined) return [];
  self.live = undefined;

  const parked = mutate<string[]>((state) => {
    const found: string[] = [];
    for (const entry of [...state.queue]) {
      if (entry.status === 'running') {
        entry.status = 'parked';
        entry.parked_at = new Date().toISOString();
        found.push(entry.trip_id);
        // Killed with no chance to settle. What it reported while running is
        // already here; what it had in flight is not, and never will be.
        // Releasing the reservation without keeping that bound is exactly the
        // undercount this whole mechanism exists to stop -- a redeploy is the
        // same event as a kill, and on a host it happens on purpose.
        const ledger = state.ledger.find((e) => e.trip_id === entry.trip_id);
        if (ledger) {
          const fromDisk = recordedCost(entry.trip_id, self.ctx?.stateDir);
          ledger.actual_usd = Math.max(ledger.actual_usd, fromDisk);
          ledger.reserved_usd = 0;
          ledger.updated_at = new Date().toISOString();
        }
        continue;
      }
      if (entry.status === 'waiting') {
        // A code claimed by a run that never started is not burned. Release the
        // claim rather than charging someone their one go for a restart they
        // did not cause.
        const code = state.codes.find((c) => c.hash === entry.code_hash);
        if (code && !code.consumed_at) {
          delete code.claimed_by;
          delete code.claimed_at;
        }
        state.queue = state.queue.filter((q) => q.trip_id !== entry.trip_id);
      }
    }
    // No run is in flight, so no envelope is held. What each run spent stays,
    // including any bound on what a killed call never reported.
    for (const e of state.ledger) e.reserved_usd = 0;

    // A run whose RUN record says it was going but which has no queue entry:
    // an earlier park that was misfiled as a failure, or a crash between the
    // two writes. Put it back so an answer can revive it, rather than leaving
    // a trip whose owner spent their code and can reach nothing.
    for (const orphan of orphanedTrips(self.ctx?.stateDir)) {
      if (state.queue.some((q) => q.trip_id === orphan.tripId)) continue;
      const code = state.codes.find((c) => c.claimed_by === orphan.tripId);
      if (!code) continue;
      state.queue.push({
        trip_id: orphan.tripId,
        status: 'parked',
        code_hash: code.hash,
        submitted_at: orphan.startedAt,
        started_at: orphan.startedAt,
        parked_at: new Date().toISOString(),
      });
      found.push(orphan.tripId);
    }
    return found;
  }, dir);

  for (const tripId of parked) {
    try {
      const store = new TripStore(tripId, self.ctx?.stateDir);
      if (readRun(store)) {
        updateRun(store, {
          status: 'parked',
          note: 'The server restarted. Nothing was lost — answer the question below and this picks up from what is saved.',
        });
      }
    } catch {
      // A trip whose state will not open is not a reason to refuse to boot.
    }
  }
  return parked;
}


/** What a trip's telemetry records say it cost. Zero when none were written. */
function recordedCost(tripId: string, stateDir?: string): number {
  try {
    return costSoFar(new TripStore(tripId, stateDir));
  } catch {
    return 0;
  }
}

/**
 * Trips whose RUN record claims a run is in progress but which no queue entry
 * covers.
 *
 * They should not exist. They do when a park was misfiled as a failure, which
 * deleted the queue entry and left the status untouched -- and the owner of
 * such a trip has spent their code and can reach nothing, because answering
 * needs a parked run and resuming needs a queue entry.
 */
function orphanedTrips(stateDir?: string): { tripId: string; startedAt: string }[] {
  const dir = stateDir ?? 'state';
  if (!existsSync(dir)) return [];
  const found: { tripId: string; startedAt: string }[] = [];
  for (const file of readdirSync(dir)) {
    if (!file.endsWith('.json')) continue;
    const tripId = file.slice(0, -'.json'.length);
    try {
      const run = readRun(new TripStore(tripId, dir));
      if (run && (run.status === 'running' || run.status === 'awaiting_answer')) {
        found.push({ tripId, startedAt: run.started_at });
      }
    } catch {
      // A trip that will not open is not a reason to refuse to boot.
    }
  }
  return found;
}

/** Stop the live run cleanly, so a shutdown parks rather than orphans. */
export function stopForShutdown(): void {
  self.live?.controller.abort(new RunStopped('shutdown', 'The server is shutting down.'));
  if (self.timer) clearInterval(self.timer);
  self.timer = undefined;
}

/** Test seam: forget the live run and the ticker without touching the file. */
export function resetRunner(): void {
  if (self.timer) clearInterval(self.timer);
  self.timer = undefined;
  self.live = undefined;
  self.ctx = undefined;
}

/** The live run, for a view that wants to say whether anything is actually moving. */
export function liveTripId(): string | undefined {
  return self.live?.tripId;
}
