/**
 * What a run actually did. Recording only — no tracing library, no exporter,
 * no dependency.
 *
 * A run used to report almost nothing you could compare. Each stage printed a
 * line and the line scrolled past; two runs of the same trip left no way to
 * tell which was slower, which cost more, or which stage quietly succeeded
 * while doing nothing. Cost and tool calls were already counted inside every
 * stage and then thrown away at the return.
 *
 * The recorder is passive. It is handed numbers the stages already had, writes
 * one append-only record at the end, and has no opinion about the plan. A run
 * that crashes still records what got that far: `finish()` takes the failure
 * rather than refusing to write.
 */

import { execFileSync } from 'node:child_process';
import { isLegKey, legsPrefix, telemetryKey } from './store/keys.js';
import type { TripStore } from './store/store.js';
import type {
  CallTelemetry,
  RunTelemetry,
  StageMetrics,
  StageTelemetry,
} from './types.js';

/**
 * Whether a stage ran a model on THIS run, judged by what it reported rather
 * than by its name.
 *
 * A name list looked right and was wrong twice over. L4 is deterministic and
 * never runs one. L6 returns early whenever nothing the traveller said
 * invalidated anything, which is the commonest outcome — so on a healthy run
 * it reports nothing either. Both are correct zeros. Flagging them would have
 * put two entries on every clean run and taught the reader to ignore the list.
 *
 * A stage that reported no metrics and made no calls did not run a model, so
 * there is nothing to compare it against.
 */
function ranModel(metrics: StageMetrics | undefined, calls: CallTelemetry[] | undefined): boolean {
  return metrics !== undefined || (calls?.length ?? 0) > 0;
}

/** HEAD, short. Null outside a checkout rather than throwing — this is bookkeeping. */
export function gitCommit(): string | null {
  try {
    return execFileSync('git', ['rev-parse', '--short', 'HEAD'], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
  } catch {
    return null;
  }
}

export interface StageHandle {
  /** Numbers the stage already had. Pass its StageResult.telemetry straight in. */
  finish(opts: {
    metrics?: StageMetrics;
    stubbed?: boolean;
    calls?: CallTelemetry[];
    failed?: unknown;
  }): void;
}

export interface RecorderOptions {
  tripId: string;
  entrypoint: string;
  fixture?: string | null;
  /**
   * Held so the record can be written from the failure path too. A run that
   * died in L3 is the one you most want the numbers for, and both entrypoints
   * let the throw escape to a top-level catch that never reaches finish().
   */
  store: TripStore;
}

export class RunRecorder {
  readonly runId: string;
  private readonly startedAt: string;
  private readonly startedMs: number;
  private readonly stages: StageTelemetry[] = [];
  private readonly opts: RecorderOptions;
  private written: RunTelemetry | undefined;

  constructor(opts: RecorderOptions) {
    this.opts = opts;
    this.startedAt = new Date().toISOString();
    this.startedMs = Date.now();
    this.runId = this.startedAt;
  }

  /**
   * What the run has spent so far, across every stage that has closed.
   *
   * The recorder is the only thing that already has this, so the run's spend
   * envelope reads it here rather than keeping a second tally that could
   * disagree with the record. It lags by one stage -- a stage in flight has not
   * reported yet -- which is why the envelope is also handed to the stage as a
   * ceiling rather than only checked between them.
   */
  spentUsd(): number {
    return this.stages.reduce((n, s) => n + s.cost_usd, 0);
  }

  /**
   * Open a stage. The handle is finished even when the stage throws, so a run
   * that died in L3 still shows L1 and L2 and shows L3 as the one that failed.
   */
  stage(name: string): StageHandle {
    const startedAt = new Date().toISOString();
    const startedMs = Date.now();
    let closed = false;
    const push = (row: StageTelemetry) => {
      if (closed) return;
      closed = true;
      this.stages.push(row);
    };
    return {
      finish: ({ metrics, stubbed = false, calls, failed }) => {
        // L2 reports per call; its stage totals are the sum of them, so they
        // cannot disagree with the rows underneath.
        const fromCalls = calls?.reduce(
          (acc, c) => ({
            cost: acc.cost + c.cost_usd,
            turns: acc.turns + c.turns,
            max: Math.max(acc.max, c.max_turns),
            // Every batch the model sent is a tool call, accepted or not. The
            // count of calls is already the note on the row; repeating it in
            // the tools column would say nothing twice.
            toolCalls: acc.toolCalls + c.batches + c.batches_rejected,
            apiMs: acc.apiMs + c.api_duration_ms,
          }),
          { cost: 0, turns: 0, max: 0, toolCalls: 0, apiMs: 0 },
        );
        push({
          stage: name,
          started_at: startedAt,
          duration_ms: Date.now() - startedMs,
          cost_usd: metrics?.cost_usd ?? fromCalls?.cost ?? 0,
          tool_calls: metrics?.tool_calls ?? fromCalls?.toolCalls ?? 0,
          turns: metrics?.turns ?? fromCalls?.turns ?? 0,
          // A fan-out stage has no single cap: twelve calls of up to 24 turns
          // each is not one call of up to 288. Summing turns and comparing
          // them to a per-call cap printed "120/24" and flagged a healthy run
          // as having hit a limit. The per-call rows carry the real ratios.
          max_turns: calls && calls.length > 0 ? null : (metrics?.max_turns ?? null),
          stubbed,
          model: ranModel(metrics, calls),
          ...(metrics?.api_duration_ms !== undefined
            ? { api_duration_ms: metrics.api_duration_ms }
            : fromCalls
              ? { api_duration_ms: fromCalls.apiMs }
              : {}),
          ...(metrics?.max_gap_ms !== undefined ? { max_gap_ms: metrics.max_gap_ms } : {}),
          ...(calls && calls.length > 0 ? { calls } : {}),
          ...(failed === undefined
            ? {}
            : { failed: failed instanceof Error ? failed.message : String(failed) }),
        });
      },
    };
  }

  /**
   * Wrap a stage call. Records on the way out either way, then rethrows — the
   * recorder never changes what the pipeline does, only what is known about it.
   */
  async around<T>(
    name: string,
    fn: () => Promise<T>,
    extract?: (value: T) => { metrics?: StageMetrics; stubbed?: boolean; calls?: CallTelemetry[] },
  ): Promise<T> {
    const handle = this.stage(name);
    try {
      const value = await fn();
      handle.finish(extract ? extract(value) : {});
      return value;
    } catch (err) {
      handle.finish({ failed: err });
      // A thrown stage ends the run in both entrypoints, so record now rather
      // than counting on a finish() the throw is about to skip past.
      try {
        this.finish(this.legCount());
        // The caller flushes after each stage; the throw is about to skip the
        // one that would have persisted this.
        this.opts.store.flush();
      } catch {
        // Recording must never be the reason a run reports the wrong error.
      }
      throw err;
    }
  }

  /**
   * Write the record. Returns it as well, so a caller can print it without
   * reading back what it just wrote.
   */
  /** Legs on the trip right now, for the failure path which has no count to hand. */
  private legCount(): number | null {
    try {
      return this.opts.store.keys(legsPrefix(this.opts.tripId)).filter(isLegKey).length;
    } catch {
      return null;
    }
  }

  /**
   * Write the record. Idempotent: the failure path writes first and the
   * success path, if it still runs, finds it already there. The key is
   * append-only, so a second write would throw rather than overwrite.
   */
  finish(legCount: number | null): RunTelemetry {
    if (this.written) return this.written;
    const finishedAt = new Date().toISOString();
    const record: RunTelemetry = {
      run_id: this.runId,
      trip_id: this.opts.tripId,
      entrypoint: this.opts.entrypoint,
      started_at: this.startedAt,
      finished_at: finishedAt,
      duration_ms: Date.now() - this.startedMs,
      cost_usd: this.stages.reduce((n, s) => n + s.cost_usd, 0),
      fixture: this.opts.fixture ?? null,
      git_commit: gitCommit(),
      leg_count: legCount,
      warm: isWarm(this.stages),
      stages: this.stages,
    };
    this.opts.store.put(telemetryKey(this.opts.tripId, this.runId), record, 'run');
    this.written = record;
    return record;
  }
}

// ---------------------------------------------------------------------------
// Anomalies. What looks wrong, stated as a question rather than a verdict.
// ---------------------------------------------------------------------------

/**
 * A run is cold only if it built the itinerary itself. L1 returns early when
 * META already exists -- no model call, no metrics -- so a pipeline run over an
 * existing trip looks like a full run and is not one.
 *
 * Exported so the report can infer it for records written before the flag.
 */
export function isWarm(stages: Pick<StageTelemetry, 'stage' | 'model'>[]): boolean {
  const l1 = stages.find((s) => s.stage === 'L1');
  return l1 === undefined || !l1.model;
}

export interface Anomaly {
  run_id: string;
  where: string;
  message: string;
}

/**
 * A stage that cost nothing, a call that recorded nothing, a stage that hit its
 * turn cap, a leg count that moved between runs.
 *
 * Each of these has a benign reading, so they are reported and not failed on:
 * L4 costs nothing by design, and a leg count can change because the itinerary
 * genuinely changed. The point is that none of them were visible at all.
 *
 * `runs` must be in chronological order; the leg-count check compares each run
 * with the one before it.
 */
export function findAnomalies(runs: RunTelemetry[]): Anomaly[] {
  const found: Anomaly[] = [];
  const ordered = [...runs].sort((a, b) => a.started_at.localeCompare(b.started_at));

  for (const [i, run] of ordered.entries()) {
    for (const stage of run.stages) {
      if (stage.failed !== undefined) {
        found.push({ run_id: run.run_id, where: stage.stage, message: `failed: ${stage.failed}` });
        continue;
      }
      // Only a stage that actually ran a model can have spent nothing wrongly.
      if (stage.model && !stage.stubbed && stage.cost_usd === 0) {
        found.push({
          run_id: run.run_id,
          where: stage.stage,
          message: 'cost $0.00 — a model stage that spent nothing usually means the session expired',
        });
      }
      if (stage.model && !stage.stubbed && stage.tool_calls === 0) {
        found.push({
          run_id: run.run_id,
          where: stage.stage,
          message: 'no tool calls — it succeeded without touching the store',
        });
      }
      if (stage.max_turns !== null && stage.turns >= stage.max_turns) {
        found.push({
          run_id: run.run_id,
          where: stage.stage,
          message: `hit the turn cap (${stage.turns}/${stage.max_turns}) — it stopped, it did not finish`,
        });
      }
      for (const call of stage.calls ?? []) {
        const at = `${stage.stage} ${call.branch} ${call.leg_id}`;
        if (call.failed !== undefined) {
          found.push({ run_id: run.run_id, where: at, message: `failed: ${call.failed}` });
          continue;
        }
        if (call.findings === 0 || call.batches === 0) {
          found.push({
            run_id: run.run_id,
            where: at,
            message: `recorded nothing (${call.batches} batches, ${call.findings} findings) for $${call.cost_usd.toFixed(2)}`,
          });
        }
        if (call.turns >= call.max_turns) {
          found.push({
            run_id: run.run_id,
            where: at,
            message: `hit the turn cap (${call.turns}/${call.max_turns})`,
          });
        }
      }
    }

    const prev = ordered[i - 1];
    if (
      prev &&
      run.leg_count !== null &&
      prev.leg_count !== null &&
      run.leg_count !== prev.leg_count
    ) {
      found.push({
        run_id: run.run_id,
        where: 'run',
        message: `${prev.leg_count} legs last run, ${run.leg_count} now — the itinerary changed under a trip that is write-once`,
      });
    }
  }

  return found;
}
