/**
 * L2.0 conditions research and L2.1 logistics research. REAL.
 *
 * One `query()` per leg per branch, run through a bounded pool. Twelve calls for
 * a six-leg trip, both branches issued together, each fanning out across legs.
 *
 * These are parallel query() calls and not subagents. The difference matters: a
 * query() with scoped tools writes its findings into the store directly, so
 * nothing has to be serialised out of a final message and pointed at. It also
 * gives per-leg retry, a per-leg budget, and a call count known before the run.
 *
 * Spawn depth is 0 because the Task tool is not in the lane. There is nothing
 * to spawn with.
 *
 * The prompts are src/prompts/l2-attire.md and l2-logistics.md.
 */

import { createSdkMcpServer, query, tool } from '@anthropic-ai/claude-agent-sdk';
import { researchBatchToolShape } from '../schemas.js';
import { loadPrompt } from '../prompts.js';
import { stageEnv } from './env.js';
import { watchdog } from './watchdog.js';
import { stoppedBy } from './limits.js';
import type { StageLimits } from './limits.js';
import { writeResearch } from '../tools/handlers.js';
import { isDayKey, isLegKey, legKey, legsPrefix, metaKey } from '../store/keys.js';
import type { TripStore } from '../store/store.js';
import type { CallTelemetry, Day, Leg, StageResult, Trip } from '../types.js';
import { describeLimits, runPool } from '../l2/pool.js';
import type { PoolLimits } from '../l2/pool.js';

/**
 * Overridable so a cheaper model can be measured against the recorded
 * baseline rather than argued about. The default is unchanged; set
 * PACKING_L2_MODEL to compare. Research has to carry a per-day confidence
 * (spec 13), so a model that returns findings without one fails the stage
 * regardless of how fast it was.
 */
const MODEL = process.env.PACKING_L2_MODEL ?? 'claude-opus-5';
const MAX_TURNS_PER_CALL = 24;

/** Set before anything runs, and logged at the top of the fan-out. */
export const LIMITS: PoolLimits = {
  spawnDepth: 0,
  // Low deliberately. Each call is a Claude Code subprocess, and this fan-out is
  // the one place in the pipeline where the process count multiplies.
  concurrency: 3,
  perCallBudgetUsd: 2,
  totalBudgetUsd: 18,
};

export type Branch = 'L2.0' | 'L2.1';

function text(t: string) {
  return { content: [{ type: 'text' as const, text: t }] };
}
function errorText(t: string) {
  return { content: [{ type: 'text' as const, text: t }], isError: true };
}

export function readLegs(store: TripStore, tripId: string): Leg[] {
  return store
    .keys(legsPrefix(tripId))
    .filter(isLegKey)
    .map((k) => store.get<Leg>(k)!)
    .sort((a, b) => a.start_date.localeCompare(b.start_date));
}

function daysOf(store: TripStore, tripId: string, legId: string): Day[] {
  return store
    .keys(legKey(tripId, legId))
    .filter(isDayKey)
    .map((k) => store.get<Day>(k)!)
    .sort((a, b) => a.date.localeCompare(b.date));
}

function conditionsTask(trip: Trip, leg: Leg, days: Day[], today: string): string {
  const activities = [...new Set(days.flatMap((d) => d.activity_type))];
  return [
    `Research conditions for one leg. Today is ${today}.`,
    '',
    `Leg ${leg.leg_id}: ${leg.location}`,
    `${leg.start_date}, ${leg.duration_days} days. Climate band ${leg.climate_band}.`,
    `Elevation ${days[0]?.elevation_band ?? 'unknown'}, exposure ${days[0]?.exposure ?? 'unknown'}.`,
    `Activities across the leg: ${activities.join(', ')}.`,
    '',
    `Traveller: ${JSON.stringify(trip.traveller)}`,
    '',
    'Day ids you may attach findings to:',
    ...days.map((d) => `  ${d.day_id}  ${d.date}  ${d.activity_type.join(' + ')}`),
    '',
    'Record findings with write_research. Use a short distinct topic slug per',
    'call so several batches coexist: conditions:temperature, conditions:wind,',
    'conditions:uv. Attach day_id where a finding is specific to a day and leave',
    'it null where it holds across the leg.',
  ].join('\n');
}

function logisticsTask(trip: Trip, leg: Leg, days: Day[], today: string): string {
  return [
    `Research logistics for one leg. Today is ${today}.`,
    '',
    `Leg ${leg.leg_id}: ${leg.location}`,
    `${leg.start_date}, ${leg.duration_days} days. Accommodation: ${leg.accommodation}.`,
    `Role: ${leg.role}. Daily load: ${leg.daily_load}.`,
    `L1 recorded laundry_access as "${leg.laundry_access}". L1 may only write`,
    '"possible" or "none", so confirming or denying it is your job.',
    leg.equipment_provided_on_site.length > 0
      ? `L1 recorded this leg as supplying: ${leg.equipment_provided_on_site.join(', ')}.`
      : 'L1 recorded this leg as supplying nothing.',
    '',
    trip.work.work_legs.includes(leg.leg_id)
      ? `This is a work leg: ${trip.work.required_hours_local} local, ${trip.work.offset_hours}h offset, video calls ${trip.work.video_calls}.`
      : 'Not a work leg.',
    '',
    'Day ids you may attach findings to:',
    ...days.map((d) => `  ${d.day_id}  ${d.date}`),
    '',
    'Record findings with write_research, one short distinct topic slug per call:',
    'logistics:laundry, logistics:inclusions, logistics:retail.',
    '',
    'If and only if you can confirm what laundry actually exists, set `resolves`',
    'on that finding to { field: "laundry_access", value: ... }. That is the only',
    'route by which a leg stops being "possible", and quantities depend on it:',
    'while it stays unresolved the whole trip is sized as one laundry-free run.',
    'Do not resolve on a booking page that merely implies a machine.',
  ].join('\n');
}

interface LegResult {
  legId: string;
  branch: Branch;
  batches: number;
  findings: number;
  resolvedLaundry?: string;
  rejections: string[];
  /** Recorded per call, because a six-leg trip is twelve calls and the leg is
   *  where they differ. A stage total would hide the one that recorded nothing. */
  costUsd: number;
  turns: number;
  durationMs: number;
  apiMs: number;
  webCalls: number;
}

async function researchOneLeg(
  store: TripStore,
  tripId: string,
  trip: Trip,
  leg: Leg,
  branch: Branch,
  today: string,
  budgetUsd: number,
  limits?: StageLimits,
): Promise<{ value: LegResult; costUsd: number }> {
  const startedMs = Date.now();
  const days = daysOf(store, tripId, leg.leg_id);
  let batches = 0;
  let findings = 0;
  let resolvedLaundry: string | undefined;
  const rejections: string[] = [];

  const server = createSdkMcpServer({
    name: 'l2',
    version: '1.0.0',
    instructions: `Research for leg ${leg.leg_id} only. Findings go through write_research, never into your reply.`,
    // Never deferred behind tool search. `tools` below leaves ToolSearch out,
    // so a deferred tool would be unreachable. Defensive: the missing-tool
    // failure itself was a shape Zod could not convert -- see lenient().
    alwaysLoad: true,
    tools: [
      tool(
        'write_research',
        'Record a batch of findings for this leg. Use a short distinct topic slug per call so batches do not collide. Every finding carries source, as_of and a per-day confidence.',
        researchBatchToolShape,
        async (args) => {
          const r = writeResearch(store, tripId, args);
          if (!r.ok) {
            rejections.push(r.error);
            return errorText(r.error);
          }
          batches++;
          const payload = args as { findings: { resolves?: { value: string } }[] };
          findings += payload.findings.length;
          for (const f of payload.findings) {
            if (f.resolves) resolvedLaundry = f.resolves.value;
          }
          return text(`Written. ${r.summary}`);
        },
      ),
    ],
  });

  // Liveness guard: an unsettled query() used to hang the stage and let the
  // whole process exit 0 with nothing recorded. See watchdog.ts.
  const dog = watchdog(`${branch} ${leg.leg_id}`, undefined, limits?.signal);
  const run = query({
    prompt:
      branch === 'L2.0'
        ? conditionsTask(trip, leg, days, today)
        : logisticsTask(trip, leg, days, today),
    options: {
      model: MODEL,
      systemPrompt: loadPrompt(branch),
      mcpServers: { l2: server },
      // The lane. Web tools to look things up, one tool to record them, and
      // deliberately no Task -- that is what makes spawn depth 0.
      // The surface. `allowedTools` is a PERMISSION allowlist -- the SDK says so:
      // "To restrict which tools are available, use the `tools` option instead."
      // Under permissionMode 'bypassPermissions' it auto-allows what is already
      // auto-allowed, so on its own it restricted nothing: the stages were
      // running on the full claude_code preset. `tools` is the lane.
      // Research needs the web and nothing else. No Bash, no Read, and no Task --
      // the absence of Task is what "spawn depth 0" means, and it only became true
      // when the surface was declared here rather than in allowedTools.
      tools: ['WebSearch', 'WebFetch'],
      allowedTools: ['WebSearch', 'WebFetch', 'mcp__l2__write_research'],
      settingSources: [],
      // settingSources does not reach account-level MCP. Without this, the
      // claude.ai connectors (Google Drive, share_file included) sat in every
      // stage's lane, callable under bypassPermissions. Only the server above.
      strictMcpConfig: true,
      // Hygiene: no parent session's socket, token or id. See env.ts.
      env: stageEnv(),
      abortController: dog.controller,
      permissionMode: 'bypassPermissions',
      maxTurns: MAX_TURNS_PER_CALL,
      maxBudgetUsd: Math.min(LIMITS.perCallBudgetUsd, budgetUsd),
    },
  });

  let costUsd = 0;
  let subtype = '';
  let resultText = '';
  let turns = 0;
  let apiMs = 0;
  let webCalls = 0;
  try {
    for await (const message of run) {
      // Proof of life. Silence, not elapsed time, is what the guard measures.
      dog.tick();
      // Every WebSearch/WebFetch the model issues. duration_api_ms cannot stand
      // in for this: measured on one Chamonix call it came back at 192.3s
      // against 176.0s of wall clock, so it sums overlapping requests rather
      // than describing a share of the call.
      if (message.type === 'assistant') {
        for (const block of message.message.content) {
          if (
            block.type === 'tool_use' &&
            (block.name === 'WebSearch' || block.name === 'WebFetch')
          ) {
            webCalls++;
          }
        }
      }
      if (message.type === 'result') {
        subtype = message.subtype;
        costUsd = message.total_cost_usd ?? 0;
        // Per research call, which is the granularity that matters: L2 is
        // most of the money and the longest window in which a redeploy can
        // land. Reported here rather than when the fan-out returns, because
        // the fan-out does not return when it is aborted.
        limits?.onSpend?.(costUsd, `${branch} ${leg.leg_id}`);
        turns = message.num_turns ?? 0;
        apiMs = message.duration_api_ms ?? 0;
        resultText = 'result' in message ? String(message.result ?? '') : '';
      }
    }
  } catch (err) {
    // The SDK throws its own "Operation aborted" from inside the loop, which
    // skips the check below and reports a cause that explains nothing.
    // Replace it with the one that names the stage and the threshold.
    if (dog.wedged) throw dog.wedged;
    if (limits?.signal?.aborted) throw stoppedBy(limits, `${branch} ${leg.leg_id}`);
    throw err;
  } finally {
    // Always: the timer is unref'd, but a live one still fires into a
    // finished stage and aborts a controller nobody is listening to.
    dog.stop();
  }
  if (dog.wedged) throw dog.wedged;
  const durationMs = Date.now() - startedMs;

  if (batches === 0 && costUsd === 0) {
    throw new Error(
      `no tool calls and no cost, which usually means the session is missing or expired. ${resultText.slice(0, 160)}`,
    );
  }
  if (batches === 0) {
    throw new Error(
      `ended "${subtype}" without recording anything. ` +
        (rejections[rejections.length - 1] ?? resultText.slice(0, 160)),
    );
  }

  return {
    value: {
      legId: leg.leg_id,
      branch,
      batches,
      findings,
      resolvedLaundry,
      rejections,
      costUsd,
      turns,
      durationMs,
      apiMs,
      webCalls,
    },
    costUsd,
  };
}

/**
 * One leg, one branch, no pool. For checking the lane is intact before paying
 * for twelve calls — `npm run l2-leg <tripId> <legId> [L2.0|L2.1]`.
 *
 * It goes through `researchOneLeg`, so what it proves is what the fan-out does.
 * A copy of the task that set up its own query() would prove nothing.
 */
export async function runL2Leg(
  store: TripStore,
  tripId: string,
  legId: string,
  branch: Branch,
): Promise<{ value: LegResult; costUsd: number }> {
  const trip = store.get<Trip>(metaKey(tripId));
  if (!trip) throw new Error('L2: no trip in state. L1 must run first.');
  const leg = readLegs(store, tripId).find((l) => l.leg_id === legId);
  if (!leg) {
    throw new Error(
      `L2: no leg "${legId}" in ${tripId}. Legs are: ${readLegs(store, tripId)
        .map((l) => l.leg_id)
        .join(', ')}`,
    );
  }
  const today = new Date().toISOString().slice(0, 10);
  return researchOneLeg(store, tripId, trip, leg, branch, today, LIMITS.perCallBudgetUsd);
}

/**
 * The topic family each branch files its findings under. A topic is
 * `family:subject`, and the family is the only thing that says which call
 * produced a record -- the key does not carry the branch.
 *
 * Read off real state rather than assumed: L2.0 writes `conditions:*`, not
 * `attire:*`, whatever the prompt file is called.
 */
const TOPIC_FAMILY: Record<Branch, string> = { 'L2.0': 'conditions', 'L2.1': 'logistics' };

/** Whether a leg and branch already have a research record on file. */
function hasResearch(store: TripStore, tripId: string, legId: string, branch: Branch): boolean {
  // LEG # id # RESEARCH # topic # as_of
  const prefix = `${legKey(tripId, legId)}#RESEARCH#`;
  const family = `${TOPIC_FAMILY[branch]}:`;
  return store.keys(prefix).some((k) => (k.split('#')[5] ?? '').startsWith(family));
}

export interface L2Options {
  /**
   * Skip a leg and branch that already has research on file.
   *
   * Research is append-only, so re-running it writes a second record under a
   * later `as_of` -- a refresh, which is a deliberate act and the most
   * expensive thing this pipeline does. A run that is being resumed after a
   * park or a restart must not perform one by accident: it is picking up where
   * it stopped, not asking the world again.
   */
  skipResearched?: boolean;
}

export async function runL2(
  store: TripStore,
  tripId: string,
  limits?: StageLimits,
  options: L2Options = {},
): Promise<[StageResult<LegResult[]>, StageResult<LegResult[]>]> {
  const trip = store.get<Trip>(metaKey(tripId));
  if (!trip) throw new Error('L2: no trip in state. L1 must run first.');
  const legs = readLegs(store, tripId);
  if (legs.length === 0) throw new Error('L2: no legs in trip state. L1 must run first.');

  const today = new Date().toISOString().slice(0, 10);

  // Both branches and every leg go into one pool, so L2.0 and L2.1 are genuinely
  // concurrent rather than one branch after the other.
  const all = legs.flatMap((leg) =>
    (['L2.0', 'L2.1'] as Branch[]).map((branch) => ({ leg, branch })),
  );
  const jobs = options.skipResearched ? all.filter((j) => !hasResearch(store, tripId, j.leg.leg_id, j.branch)) : all;
  if (jobs.length < all.length) {
    console.log(`  [L2] ${all.length - jobs.length} of ${all.length} call(s) already have research on file; not re-running them.`);
  }
  if (jobs.length === 0) {
    console.log('  [L2] every leg already has research for both branches.');
  }

  // What this run may still spend, not what a fan-out may spend in general.
  const remaining = limits?.remainingUsd?.() ?? LIMITS.totalBudgetUsd;
  if (remaining < LIMITS.totalBudgetUsd) {
    // The run's envelope is the binding constraint here, not the fan-out's own
    // ceiling. A research pass cut short by the budget produces fewer findings
    // and otherwise looks exactly like one that finished.
    limits?.onBudgetBound?.({ stage: 'L2', ceilingUsd: LIMITS.totalBudgetUsd, remainingUsd: remaining });
  }
  const limitsForRun: PoolLimits = {
    ...LIMITS,
    totalBudgetUsd: Math.max(0, Math.min(LIMITS.totalBudgetUsd, remaining)),
  };
  console.log(describeLimits(limitsForRun, jobs.length));

  const failures: string[] = [];
  // A row per job, so a call that threw is still a row. Dropping it would make
  // a run that failed four calls look like a run that only ever issued eight.
  const failedCalls = new Map<number, string>();
  const outcome = await runPool(
    jobs.map(
      (j) => (budgetLeft: number) =>
        researchOneLeg(store, tripId, trip, j.leg, j.branch, today, budgetLeft, limits),
    ),
    limitsForRun,
    (index, error) => {
      // Partial failure: proceed with what returned, log what did not.
      const j = jobs[index]!;
      const message = error instanceof Error ? error.message : String(error);
      failures.push(`${j.branch} ${j.leg.leg_id}: ${message}`);
      failedCalls.set(index, message);
      console.error(`  [${j.branch}] ${j.leg.leg_id} failed: ${message.slice(0, 160)}`);
    },
  );

  if (outcome.skipped > 0) {
    console.error(
      `  [L2] ${outcome.skipped} call(s) never started: the $${limitsForRun.totalBudgetUsd.toFixed(2)} total budget was reached.`,
    );
  }

  const done = outcome.results.filter((r): r is LegResult => r !== undefined);

  // Every job becomes a row, in the order they were issued.
  const callRows: CallTelemetry[] = jobs.map((j, index) => {
    const result = outcome.results[index];
    const failed = failedCalls.get(index);
    return {
      leg_id: j.leg.leg_id,
      branch: j.branch,
      duration_ms: result?.durationMs ?? 0,
      api_duration_ms: result?.apiMs ?? 0,
      web_calls: result?.webCalls ?? 0,
      cost_usd: result?.costUsd ?? 0,
      turns: result?.turns ?? 0,
      max_turns: MAX_TURNS_PER_CALL,
      findings: result?.findings ?? 0,
      batches: result?.batches ?? 0,
      batches_rejected: result?.rejections.length ?? 0,
      // The pool does not retry, so this is 1 everywhere. See CallTelemetry.
      attempts: 1,
      ...(failed === undefined ? {} : { failed: failed.slice(0, 200) }),
    };
  });

  const summarise = (b: Branch): StageResult<LegResult[]> => {
    const rows = done.filter((r) => r.branch === b);
    return {
      stage: b,
      stubbed: false,
      keysWritten: rows.flatMap((r) => Array.from({ length: r.batches }, () => `${r.legId}:${b}`)),
      output: rows,
      calls: callRows.filter((c) => c.branch === b),
    };
  };

  const totalFindings = done.reduce((n, r) => n + r.findings, 0);
  const rejected = done.reduce((n, r) => n + r.rejections.length, 0);
  const resolved = done.filter((r) => r.resolvedLaundry);

  console.log(
    `  [L2] ${done.length}/${jobs.length} calls succeeded, ${totalFindings} findings, ` +
      `$${outcome.spentUsd.toFixed(2)} spent` +
      (rejected > 0 ? `, ${rejected} rejected batch(es)` : '') +
      (failures.length > 0 ? `, ${failures.length} failed` : ''),
  );
  if (resolved.length > 0) {
    console.log(
      `  [L2.1] laundry resolved on ${resolved.length} leg(s): ` +
        resolved.map((r) => `${r.legId}=${r.resolvedLaundry}`).join(', '),
    );
  }

  return [summarise('L2.0'), summarise('L2.1')];
}
