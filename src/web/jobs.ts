/**
 * Pipeline runs as background jobs, keyed by trip id, and the view of a trip
 * the browser polls.
 *
 * A job is the pipeline running in this server process with a web asker and a
 * store it shares with the reader, so a poll sees what a stage has written
 * before the stage's own flush. Everything the page needs is derived from trip
 * state; the registry only adds the two things that cannot be persisted -- the
 * live store and the resolver behind a pending question.
 *
 * That is also the limit. If the server process stops, the run stops with it,
 * and trip state still says "running". The view reports that as interrupted
 * rather than showing a spinner nothing is behind.
 */

import { randomBytes } from 'node:crypto';
import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
// TYPE ONLY, deliberately. A static import here reaches the orchestrator, the
// stages and the Agent SDK, so merely rendering a stored plan would load the
// whole agent. The read path -- readTrip and listTrips, which is all a
// read-only deploy serves -- must pull in nothing but the store and
// renderPlan. The value is imported lazily where a run actually starts.
import type { runPipeline } from '../orchestrator.js';
import { renderPlan } from '../l5/render.js';
import type { L4Output } from '../stages/l4.js';
import {
  questionKey,
  isDayKey,
  isLegKey,
  legKey,
  legsPrefix,
  matchKey,
  metaKey,
  profileKey,
  questionsPrefix,
  telemetryPrefix,
  tripPrefix,
} from '../store/keys.js';
import { TripStore } from '../store/store.js';
// A bare constants module, deliberately. See the note on the orchestrator
// import: the read path must not pull in Zod and the schemas either.
import { REQUIRED_ELICITATIONS } from '../elicitations.js';
import type { Leg, ProfileEntry, Question, RunState, RunTelemetry, Trip } from '../types.js';
import { recordAnswer, webAsker, writeAnswer } from './asker.js';
import { INVITE_MODE, positionOf, readControl } from './control.js';
import type { AnswerResult, WebAsker } from './asker.js';
import { readRun, startRunState, updateRun } from './run-state.js';

/**
 * Where trip state lives. Relative paths resolve against the process's working
 * directory, which is the app root locally and the WORKDIR in a container.
 *
 * Environment-driven so a read-only image can point at state baked in at build
 * time without a volume. The default is what it has always been.
 */
export const STATE_DIR = process.env.STATE_DIR ?? 'state';

/**
 * Plans that are published, kept apart from plans visitors produce.
 *
 * Unset by default, and then there is one directory and nothing changes: a
 * single-user install lists everything it has, which is what it should do.
 *
 * Set, and the two become different things. The catalogue -- what the home page
 * lists -- is this directory alone, so a trip someone else submitted is not on
 * it and is reachable only by its own URL. Runs write to STATE_DIR and nothing
 * constructs a writable store over this one, so the published plans cannot be
 * overwritten, renamed or re-run by a visitor. That is the isolation guarantee,
 * and it is a property of the layout rather than a rule a caller has to keep.
 */
const PUBLISHED_DIR = process.env.PUBLISHED_DIR;

/**
 * A viewer serves stored plans and starts nothing.
 *
 * It exists because the deployable configuration binds 0.0.0.0, and starting a
 * run spends real money. Locally that was guarded by binding loopback; in a
 * container that is not an option, so the guard moves to the routes that can
 * spend. Off by default, so nothing about a local run changes.
 */
export const READ_ONLY = process.env.READ_ONLY === '1' || process.env.READ_ONLY === 'true';

/** The refusal both mutating routes return, so they cannot drift apart. */
export function readOnlyRefusal(): Response {
  return Response.json(
    {
      error:
        'This deployment is read-only: it serves plans that already exist and cannot start a run or answer a question. Run the agent locally and deploy its state.',
    },
    { status: 403 },
  );
}

/** Also a file name and a key segment, so nothing that could be a path or contain '#'. */
const TRIP_ID = /^[a-z0-9][a-z0-9-]{0,63}$/;

export function isTripId(value: string): boolean {
  return TRIP_ID.test(value);
}

/**
 * A trip id from whatever the person typed, or from the first line of the
 * description, with random bytes on the end.
 *
 * The suffix is what makes the id unguessable, and the id is the only thing
 * standing between one visitor's trip and another's: there are no accounts, so
 * the URL is the capability. A readable slug alone made `/trips/paris-trip`
 * something a stranger could type.
 *
 * It also replaces the timestamp the unnamed case used to carry. That existed
 * so pasting the same text twice was two trips rather than a refusal, which
 * four bytes of randomness does better.
 */
export function tripIdFrom(
  name: string,
  tripText: string,
  suffix: () => string = () => randomBytes(4).toString('hex'),
): string {
  const slug = (s: string) =>
    s
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      // 40 + '-' + 8 stays inside the 64 TRIP_ID allows.
      .slice(0, 40)
      .replace(/-+$/, '');
  const firstLine = tripText.split('\n').find((l) => l.trim().length > 0) ?? '';
  const stem = slug(name) || slug(firstLine) || 'trip';
  return `${stem}-${suffix()}`;
}

interface Job {
  store: TripStore;
  asker: WebAsker;
}

// On globalThis so the registry outlives the dev server re-evaluating this
// module. The run it points at is still going; losing the map would strand it.
const registry = globalThis as { __packingJobs?: Map<string, Job> };
const jobs = (registry.__packingJobs ??= new Map<string, Job>());

export type StartResult = { ok: true; tripId: string } | { ok: false; error: string };

/**
 * What the submit form collects for L1, keyed by elicitation id.
 *
 * The form is the asker for these three. CLAUDE.md's rule is that L1 must not
 * default them, not that a terminal has to collect them -- and asking up front
 * is better than asking mid-run: the traveller is already there, and a run does
 * not sit open waiting on a question that was answerable before it started.
 *
 * Filed as answered QUESTION records before the pipeline starts, which is the
 * mechanism rather than a shortcut around it: askUser short-circuits on a
 * recorded question and write_itinerary checks the same records, so both the
 * elicitation and its enforcement are unchanged.
 */
export type Elicited = Record<string, string>;

export interface StartOptions {
  stateDir?: string;
  publishedDir?: string;
  /** Answers to REQUIRED_ELICITATIONS collected before the run, by id. */
  elicited?: Elicited;
  /** The pipeline to run. Replaced in tests, which have no model to call. */
  run?: typeof runPipeline;
  /**
   * Pick up trip state that already exists: a run that was parked, or one a
   * restart interrupted. Skips the already-exists refusal and the elicitation
   * filing, because both have happened once already.
   */
  resume?: boolean;
  /** Stops the run. See the runner: parking, abandonment and shutdown. */
  signal?: AbortSignal;
  /** What this run may spend in total, across every stage and re-plan pass. */
  budgetUsd?: number;
  /** A size the caller refuses to pay for, applied after L1 and before L2. */
  checkScale?: (size: { legs: number; days: number }) => string | null;
  /** Money as the run spends it, so a run that never returns is still charged for. */
  onSpend?: (spend: { measuredUsd: number; unmeasuredBoundUsd: number }) => void;
  /**
   * Told how the run ended, with what it cost.
   *
   * When it is supplied the caller owns the terminal RunState: a parked run and
   * a failed one are not the same thing, and only the caller holding the queue
   * slot knows which this was. Without it, this module records done or failed
   * as it always has.
   */
  onEnd?: (outcome: { error?: unknown; costUsd: number; unmeasuredUsd?: number }) => void;
}

export function startRun(tripId: string, tripText: string, options: StartOptions = {}): StartResult {
  const stateDir = options.stateDir ?? STATE_DIR;
  const publishedDir = options.publishedDir ?? PUBLISHED_DIR;
  // Resolved at call time, not import time. See the note on the import.
  const run =
    options.run ??
    (async (opts: Parameters<typeof runPipeline>[0]) =>
      (await import('../orchestrator.js')).runPipeline(opts));

  if (!isTripId(tripId)) {
    return { ok: false, error: `"${tripId}" is not a usable trip id. Lowercase letters, digits and hyphens.` };
  }
  if (tripText.trim().length === 0) {
    return { ok: false, error: 'The trip description is empty.' };
  }
  if (jobs.has(tripId)) {
    return { ok: false, error: `A run on "${tripId}" is already going.` };
  }
  // A visitor run may never be started on the id of a published plan. A random
  // suffix makes a collision implausible rather than impossible, and this is
  // the one case where it would matter, so it is checked rather than reasoned
  // about.
  if (publishedDir !== undefined && existsSync(join(publishedDir, `${tripId}.json`))) {
    return { ok: false, error: `A trip called "${tripId}" already exists. Give this one a different name.` };
  }

  // Constructing a store reads; it does not write. Nothing below is persisted
  // until the checks have passed.
  const store = new TripStore(tripId, stateDir);

  // The guard is the itinerary, not the file.
  //
  // It used to be the file, and that became wrong in both directions once a run
  // could be queued: a queued trip has a RUN record on disk before it starts,
  // so the run refused its own trip as a duplicate and nothing ever ran. What
  // must not happen is a *second* extraction over an existing itinerary --
  // META, LEG and DAY are write-once, so it would keep the first one's legs and
  // pay for research again on top of them.
  if (store.has(metaKey(tripId)) && options.resume !== true) {
    return {
      ok: false,
      error: `A trip called "${tripId}" already has an itinerary. Give this one a different name.`,
    };
  }

  // The requirement is that the three are on record, not that this call
  // supplied them: a resumed run filed them the first time round, and a queued
  // one filed them at submit. Checked before anything is written, so a
  // submission missing an answer leaves no trip behind to collide with the
  // corrected one.
  const elicited = options.elicited ?? {};
  const missing = REQUIRED_ELICITATIONS.filter(
    (r) =>
      (elicited[r.id] ?? '').trim().length === 0 &&
      store.get<Question>(questionKey(tripId, r.id))?.status !== 'answered',
  );
  if (missing.length > 0) {
    return {
      ok: false,
      error: `Three things have to be answered before a run starts: ${missing
        .map((r) => r.question)
        .join(' ')}`,
    };
  }

  // The signal reaches the asker as well as the stages: parking aborts a run
  // exactly while it is waiting on a question, and a poll loop nobody stops
  // would outlive the run it belongs to.
  // The last spend report the run made. On the failure path the stage totals
  // are unreliable -- an aborted query() emits no result message, so the stage
  // records $0 for work that really happened -- and this is what was observed
  // before it stopped.
  let lastSpend = { measuredUsd: 0, unmeasuredBoundUsd: 0 };

  const asker = webAsker(store, options.signal ? { signal: options.signal } : {});
  if (!readRun(store)) startRunState(store);
  // Filed before the pipeline starts, so L1 finds them on its first turn. Only
  // what this call supplied: anything already answered is already right.
  for (const r of REQUIRED_ELICITATIONS.filter((x) => (elicited[x.id] ?? '').trim().length > 0)) {
    writeAnswer(
      store,
      {
        question_id: r.id,
        question: r.question,
        finding: r.finding,
        what_it_changes: r.whatItChanges,
      },
      elicited[r.id]!.trim(),
      'web-form',
    );
  }

  jobs.set(tripId, { store, asker });

  void run({
    tripText,
    tripId,
    asker: asker.ask,
    store,
    onStage: (stage) => updateRun(store, { stage }),
    ...(options.signal ? { signal: options.signal } : {}),
    ...(options.budgetUsd === undefined ? {} : { budgetUsd: options.budgetUsd }),
    ...(options.resume === true ? { resume: true } : {}),
    ...(options.checkScale ? { checkScale: options.checkScale } : {}),
    ...(options.onSpend
      ? {
          onSpend: (spend) => {
            lastSpend = spend;
            options.onSpend!(spend);
          },
        }
      : {}),
  })
    .then((outcome) => {
      const truncated = truncationNote(outcome.truncated);
      if (!options.onEnd) {
        updateRun(store, {
          status: 'done',
          stage: null,
          pending: null,
          ...(truncated ? { truncated } : {}),
          ...(outcome.l5.narrative ? { narrative: outcome.l5.narrative } : {}),
        });
      } else {
        // The caller owns the status, but the narrative is the run's own output
        // and nobody else has it.
        updateRun(store, {
          status: 'done',
          stage: null,
          pending: null,
          note: truncated
            ? 'Finished, but short.'
            : outcome.replanned
              ? 'Finished. Your answers changed the plan, so it was recomputed after the summary was written.'
              : 'Finished.',
          ...(truncated ? { truncated } : {}),
          ...(outcome.l5.narrative ? { narrative: outcome.l5.narrative } : {}),
        });
      }
      options.onEnd?.({ costUsd: Math.max(outcome.telemetry.cost_usd, lastSpend.measuredUsd) });
    })
    .catch((err: unknown) => {
      console.error(`run ${tripId} failed: ${err instanceof Error ? err.message : String(err)}`);
      // A run that ran out of money mid-pipeline leaves whatever plan it had
      // got to, and that plan must not read as finished.
      // Matched by name, not by `instanceof BudgetSpent`. Importing the class
      // is a VALUE import from the orchestrator, which reaches the stages and
      // the Agent SDK -- the one thing this module must not do. That exact
      // regression has happened twice; see the note on the import above.
      const budgetStop =
        err instanceof Error && err.name === 'BudgetSpent'
          ? (err as Error & { truncated?: string[] })
          : undefined;
      const truncated = budgetStop ? truncationNote(budgetStop.truncated ?? [], true) : undefined;
      if (truncated) updateRun(store, { truncated });
      if (!options.onEnd) {
        // The stage that failed stays named: it is where the run stopped.
        updateRun(store, {
          status: 'failed',
          pending: null,
          error: err instanceof Error ? err.message : String(err),
        });
      } else {
        // A stopped run is not a failed one, and only the caller knows which
        // this was -- so record the reason and leave the status to it. The
        // pending question stays: parking must not clear what is being asked.
        updateRun(store, { error: err instanceof Error ? err.message : String(err) });
      }
      // The bound on the call that was in flight, which reported nothing. A
      // clean end has none; an abort or a budget stop does, and dropping it is
      // the undercount.
      options.onEnd?.({
        error: err,
        costUsd: Math.max(lastRunCost(store), lastSpend.measuredUsd),
        unmeasuredUsd: lastSpend.unmeasuredBoundUsd,
      });
    })
    .finally(() => {
      jobs.delete(tripId);
    });

  return { ok: true, tripId };
}

/**
 * Hand an answer to a waiting run.
 *
 * It goes through the run's own store, not a fresh one: a second TripStore over
 * the same trip would flush its own copy of the records over the first's. The
 * answer is a write to trip state rather than a call into the asker, so this
 * function no longer knows or cares how the run is waiting -- which is what a
 * worker outside the request would need.
 *
 * A live job is still required. Without one nothing is polling, and the page
 * shows such a run as interrupted and offers no question to answer.
 */
/**
 * What a trip has cost across every recorded run of it.
 *
 * Read from TELEMETRY rather than from the outcome, because the failure path
 * has no outcome: the recorder writes a record on the way out of a stage that
 * threw, so an aborted run has already recorded what it spent by the time this
 * runs. Settling from anywhere else would be settling from a number nobody
 * kept.
 */
export function lastRunCost(store: TripStore): number {
  return store
    .list<RunTelemetry>(telemetryPrefix(store.tripId))
    .reduce((n, r) => n + r.cost_usd, 0);
}


/**
 * The sentence shown above a plan the budget cut short.
 *
 * Written here rather than by the view because the view would have to infer it
 * from a cost, and a run can finish under its envelope having already
 * truncated L2. Only the pipeline knows, so only the pipeline says.
 */
function truncationNote(stages: string[] | undefined, stopped = false): string | undefined {
  // Tolerates undefined: an outcome from an older shape, or from a caller that
  // supplies its own pipeline, must not take the run down on the success path.
  if (!stages || stages.length === 0) return undefined;
  const which = stages.join(', ');
  return stopped
    ? `This plan is incomplete. The run reached its spending limit and stopped at ${which}, so what is below is as far as it got — not a finished plan.`
    : `This plan is short. The run reached its spending limit, so ${which} ${stages.length === 1 ? 'was' : 'were'} cut off before finishing. Treat gaps and quantities as provisional.`;
}

export function postAnswer(
  tripId: string,
  questionId: string,
  answer: string | null,
  stateDir = STATE_DIR,
): AnswerResult {
  const job = jobs.get(tripId);
  if (job) return recordAnswer(job.store, questionId, answer);

  // No live job. A parked run is exactly that and is still expecting an
  // answer: nothing is polling, but the question is on disk and the answer
  // belongs on disk beside it, where the resumed run picks it up. Opening a
  // second store here is safe only because there is no first one -- that is
  // what parked means.
  if (!existsSync(join(stateDir, `${tripId}.json`))) {
    return { ok: false, error: `There is no trip called "${tripId}".` };
  }
  const store = new TripStore(tripId, stateDir);
  const run = readRun(store);
  if (run?.status !== 'parked') {
    return {
      ok: false,
      error: 'This run is not active in the server any more, so there is nothing waiting for the answer.',
    };
  }
  return recordAnswer(store, questionId, answer);
}

// ---------------------------------------------------------------------------
// The view
// ---------------------------------------------------------------------------

export interface TripView {
  trip_id: string;
  name: string | null;
  /**
   * `interrupted`: trip state says the run is in progress, but no job in this
   * server is behind it. `none`: the trip was not run from the browser.
   */
  status: RunState['status'] | 'interrupted' | 'none';
  run: RunState | null;
  written: { label: string; count: number }[];
  legs: {
    leg_id: string;
    location: string;
    start_date: string;
    duration_days: number;
    /** Research topics on file for the leg, in the order they were written. */
    research: string[];
  }[];
  /** Asked and settled so far, oldest first. */
  questions: Question[];
  /** renderPlan's output, once there is a profile and a match to render. */
  plan: string | null;
  /**
   * Whether this deployment gates runs behind an invite code.
   *
   * The page needs it to decide who it is talking to: operator advice such as
   * `npm run resume` is noise to a visitor, and worse, it is an instruction
   * they cannot follow.
   */
  invite_mode: boolean;
  /**
   * Place in the queue, 1-based, or null when this trip is not waiting.
   *
   * Computed from control state on every read rather than stored on the RUN
   * record: a position is only true relative to the other trips, so a cached
   * one is wrong the moment somebody ahead finishes.
   */
  queue_position: number | null;
}

/**
 * The store a trip is read through: the live one if a run is holding it, then
 * visitor state, then published state.
 *
 * Published state is opened read-only. No read path flushes, so that guards
 * against a future one rather than anything today -- but "nothing writes to the
 * published plans" is the isolation guarantee, and the store is where it can be
 * made true rather than remembered.
 */
function openStore(tripId: string, stateDir: string, publishedDir = PUBLISHED_DIR): TripStore | undefined {
  const live = jobs.get(tripId)?.store;
  if (live) return live;
  if (existsSync(join(stateDir, `${tripId}.json`))) return new TripStore(tripId, stateDir);
  if (publishedDir !== undefined && existsSync(join(publishedDir, `${tripId}.json`))) {
    return new TripStore(tripId, publishedDir, true);
  }
  return undefined;
}

/**
 * `interrupted` means trip state claims a run is in progress and nothing in
 * this process is behind it.
 *
 * `queued` and `parked` are deliberately not that. Both are states where no job
 * exists *by design* -- one has not started, the other gave up its turn -- and
 * reporting them as interrupted would tell a visitor their run had died when it
 * is sitting exactly where it should be.
 */
function statusOf(tripId: string, run: RunState | null): TripView['status'] {
  if (!run) return 'none';
  const inProgress = run.status === 'running' || run.status === 'awaiting_answer';
  return inProgress && !jobs.has(tripId) ? 'interrupted' : run.status;
}

export function readTrip(
  tripId: string,
  stateDir = STATE_DIR,
  publishedDir = PUBLISHED_DIR,
): TripView | undefined {
  if (!isTripId(tripId)) return undefined;
  const store = openStore(tripId, stateDir, publishedDir);
  if (!store) return undefined;

  const run = readRun(store) ?? null;
  const status = statusOf(tripId, run);

  const trip = store.get<Trip>(metaKey(tripId));
  const legKeys = store.keys(legsPrefix(tripId));
  const legs = legKeys
    .filter(isLegKey)
    .map((k) => store.get<Leg>(k)!)
    .sort((a, b) => a.start_date.localeCompare(b.start_date))
    .map((leg) => ({
      leg_id: leg.leg_id,
      location: leg.location,
      start_date: leg.start_date,
      duration_days: leg.duration_days,
      research: store
        .keys(`${legKey(tripId, leg.leg_id)}#RESEARCH`)
        // LEG # id # RESEARCH # topic # as_of
        .map((k) => k.split('#')[5]!),
    }));

  const profile = store.get<ProfileEntry[]>(profileKey(tripId));
  const match = store.get<L4Output>(matchKey(tripId));
  const questions = store
    .list<Question>(questionsPrefix(tripId))
    .sort((a, b) => a.asked_at.localeCompare(b.asked_at));

  const written = [
    { label: 'legs', count: legs.length },
    { label: 'days', count: legKeys.filter(isDayKey).length },
    { label: 'research batches', count: legs.reduce((n, l) => n + l.research.length, 0) },
    { label: 'profile entries', count: profile?.length ?? 0 },
    { label: 'requirements', count: store.keys(`${tripPrefix(tripId)}#REQUIREMENT`).length },
    { label: 'gaps', count: match?.gaps.length ?? 0 },
    { label: 'decisions', count: store.keys(`${tripPrefix(tripId)}#DECISION`).length },
    { label: 'questions', count: questions.length },
  ];

  return {
    trip_id: tripId,
    name: trip?.name ?? null,
    status,
    invite_mode: INVITE_MODE,
    queue_position: INVITE_MODE ? positionOf(readControl(), tripId) : null,
    run,
    written,
    legs,
    questions,
    // The same text the CLI prints and L5 reads, so the person in the browser
    // and the model are looking at the same plan.
    plan: trip && profile && match ? renderPlan(store, tripId, profile, match) : null,
  };
}

export interface TripSummary {
  trip_id: string;
  name: string | null;
  status: TripView['status'];
  has_plan: boolean;
  /**
   * Legs on the trip. Here so the submit form can point at a published plan
   * bigger than the size limit as the answer to "what about longer trips?" --
   * found rather than hard-coded, so it stays true if the published set
   * changes.
   */
  legs: number;
}

/**
 * The catalogue: what the home page lists.
 *
 * With no published directory set there is one directory and this lists all of
 * it, in-flight runs included -- a single-user install should show its own
 * trips. With one set, the catalogue is that directory alone and a trip a
 * visitor submitted never appears here, nor does one running right now. It is
 * reachable by its own URL and nowhere else, which is the whole of the
 * isolation between visitors.
 */
export function listTrips(
  stateDir = STATE_DIR,
  publishedDir = PUBLISHED_DIR,
): TripSummary[] {
  const split = publishedDir !== undefined;
  const dir = publishedDir ?? stateDir;
  const onDisk = existsSync(dir)
    ? readdirSync(dir)
        .filter((f) => f.endsWith('.json'))
        .map((f) => f.slice(0, -'.json'.length))
    : [];
  return [...new Set(split ? onDisk : [...jobs.keys(), ...onDisk])]
    .filter(isTripId)
    .sort()
    .flatMap((id) => {
      const store = openStore(id, stateDir, publishedDir);
      if (!store) return [];
      return [
        {
          trip_id: id,
          name: store.get<Trip>(metaKey(id))?.name ?? null,
          status: statusOf(id, readRun(store) ?? null),
          has_plan: store.has(matchKey(id)) && store.has(profileKey(id)),
          legs: store.keys(legsPrefix(id)).filter(isLegKey).length,
        } satisfies TripSummary,
      ];
    });
}
