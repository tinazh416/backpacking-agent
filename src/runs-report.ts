/**
 * The recorded runs, as a table. Printing only.
 *
 * Plain ASCII and no dependency. The columns are fixed-width because the
 * question this answers is comparative — which stage got slower, which run
 * cost more — and that only reads if the numbers line up under each other.
 */

import type { RunTelemetry, StageTelemetry } from './types.js';
import { findAnomalies, isWarm } from './telemetry.js';
import { IDLE_TIMEOUT_MS } from './stages/watchdog.js';

function pad(s: string, w: number): string {
  return s.length >= w ? s.slice(0, w) : s + ' '.repeat(w - s.length);
}
function padLeft(s: string, w: number): string {
  return s.length >= w ? s.slice(0, w) : ' '.repeat(w - s.length) + s;
}

/**
 * Cold runs built their own itinerary; warm ones did not. Reads the recorded
 * flag, and falls back to deriving it for records written before the flag
 * existed -- those are still worth comparing, just not against each other
 * blind.
 */
function warmth(run: RunTelemetry): 'warm' | 'cold' {
  const warm = run.warm ?? isWarm(run.stages);
  return warm ? 'warm' : 'cold';
}

function secs(ms: number): string {
  if (ms < 1000) return `${ms}ms`;
  if (ms < 60_000) return `${(ms / 1000).toFixed(1)}s`;
  const m = Math.floor(ms / 60_000);
  return `${m}m${String(Math.round((ms % 60_000) / 1000)).padStart(2, '0')}s`;
}

function money(usd: number): string {
  return `$${usd.toFixed(2)}`;
}

/** `23/24` when there is a cap, `-` for a stage that runs no model. */
function turnRatio(s: StageTelemetry): string {
  if (s.max_turns === null) return '-';
  return `${s.turns}/${s.max_turns}`;
}

/**
 * Seconds per turn. The useful shape for a research call: a slow call with few
 * turns is thinking, a slow call with many is grinding through searches.
 *
 * api_duration_ms deliberately does NOT appear here. It sums overlapping
 * model requests -- measured at 192.3s against 176.0s of wall clock on one
 * Chamonix call -- so subtracting it from wall time to get "waiting" produces
 * a negative number, which is how that mistake was caught.
 */
function pace(durationMs: number, turns: number): string {
  if (turns <= 0 || durationMs <= 0) return '';
  return `${(durationMs / 1000 / turns).toFixed(1)}s/turn`;
}

function stageRows(run: RunTelemetry): string[] {
  const out: string[] = [];
  out.push(
    `  ${pad('stage', 7)}${padLeft('dur', 8)}${padLeft('cost', 9)}` +
      `${padLeft('tools', 7)}${padLeft('turns', 9)}  note`,
  );
  for (const s of run.stages) {
    const note = s.failed
      ? `FAILED: ${s.failed.slice(0, 48)}`
      : s.stubbed
        ? 'stubbed'
        : !s.model
          ? 'no model'
          : [
              s.calls ? `${s.calls.length} calls` : '',
              // Seconds-per-turn is meaningless for a fan-out: wall clock is
              // the longest wave, not the sum of the calls, so dividing it by
              // every call's turns understates the pace by the concurrency.
              // The per-call rows carry the real figure.
              s.calls ? '' : pace(s.duration_ms, s.turns),
              // Against the threshold, not alone: 46s means nothing until you
              // know the guard fires at 300s.
              s.max_gap_ms !== undefined
                ? `gap ${(s.max_gap_ms / 1000).toFixed(0)}s/${IDLE_TIMEOUT_MS / 1000}s`
                : '',
            ]
              .filter(Boolean)
              .join(', ');
    out.push(
      `  ${pad(s.stage, 7)}${padLeft(secs(s.duration_ms), 8)}${padLeft(money(s.cost_usd), 9)}` +
        `${padLeft(String(s.tool_calls), 7)}${padLeft(turnRatio(s), 9)}  ${note}`,
    );
    // L2 only. The leg is where twelve calls differ from each other, and a
    // stage total would average away the one that spent and recorded nothing.
    for (const c of s.calls ?? []) {
      const detail = c.failed
        ? `FAILED: ${c.failed.slice(0, 44)}`
        : [
            `${c.batches} batches, ${c.findings} findings`,
            c.batches_rejected > 0 ? `${c.batches_rejected} rejected` : '',
            `${c.web_calls} searches`,
            pace(c.duration_ms, c.turns),
          ]
            .filter(Boolean)
            .join(', ');
      out.push(
        `    ${pad(`${c.branch} ${c.leg_id}`, 26)}${padLeft(secs(c.duration_ms), 7)}` +
          `${padLeft(money(c.cost_usd), 8)}${padLeft(`${c.turns}/${c.max_turns}`, 8)}  ${detail}`,
      );
    }
  }
  return out;
}

export function renderRuns(runs: RunTelemetry[]): string {
  if (runs.length === 0) {
    return 'No runs recorded for this trip yet. Telemetry is written when a run finishes.';
  }

  const ordered = [...runs].sort((a, b) => a.started_at.localeCompare(b.started_at));
  const out: string[] = [];

  out.push('');
  out.push('RUNS');
  out.push('-'.repeat(78));
  out.push(
    `  ${pad('started', 21)}${pad('entrypoint', 17)}${padLeft('dur', 8)}` +
      `${padLeft('cost', 9)}${padLeft('legs', 6)}${pad('  temp', 8)}commit`,
  );
  for (const r of ordered) {
    out.push(
      `  ${pad(r.started_at.replace('T', ' ').slice(0, 19), 21)}${pad(r.entrypoint, 17)}` +
        `${padLeft(secs(r.duration_ms), 8)}${padLeft(money(r.cost_usd), 9)}` +
        `${padLeft(r.leg_count === null ? '-' : String(r.leg_count), 6)}` +
        `${pad(warmth(r) === 'warm' ? '  warm' : '  cold', 8)}${r.git_commit ?? '-'}`,
    );
  }
  const temps = new Set(ordered.map(warmth));
  if (temps.size > 1) {
    out.push('');
    out.push(
      '  Mixed warm and cold runs below. A warm run skipped L1 because the',
    );
    out.push(
      '  itinerary already existed, so its wall clock is not comparable to a',
    );
    out.push('  cold one that built it.');
  }

  for (const r of ordered) {
    out.push('');
    out.push(
      `${r.started_at.replace('T', ' ').slice(0, 19)}  ${r.entrypoint}` +
        (r.fixture ? `  ${r.fixture}` : ''),
    );
    out.push('-'.repeat(78));
    out.push(...stageRows(r));
  }

  const anomalies = findAnomalies(ordered);
  out.push('');
  out.push('-'.repeat(78));
  if (anomalies.length === 0) {
    out.push('Nothing looks wrong.');
  } else {
    // Reported, never failed on. Each has a benign reading; the point is that
    // none of them were visible before.
    out.push(`${anomalies.length} thing(s) worth a look:`);
    for (const a of anomalies) {
      out.push(`  ! ${pad(a.where, 18)} ${a.message}`);
      if (ordered.length > 1) {
        out.push(`    ${a.run_id.replace('T', ' ').slice(0, 19)}`);
      }
    }
  }
  return out.join('\n');
}
