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
import { researchBatchSchema } from '../schemas.js';
import { loadPrompt } from '../prompts.js';
import { writeResearch } from '../tools/handlers.js';
import { isDayKey, isLegKey, legKey, legsPrefix, metaKey } from '../store/keys.js';
import type { TripStore } from '../store/store.js';
import type { Day, Leg, StageResult, Trip } from '../types.js';
import { describeLimits, runPool } from '../l2/pool.js';
import type { PoolLimits } from '../l2/pool.js';

const MODEL = 'claude-opus-5';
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
}

async function researchOneLeg(
  store: TripStore,
  tripId: string,
  trip: Trip,
  leg: Leg,
  branch: Branch,
  today: string,
  budgetUsd: number,
): Promise<{ value: LegResult; costUsd: number }> {
  const days = daysOf(store, tripId, leg.leg_id);
  let batches = 0;
  let findings = 0;
  let resolvedLaundry: string | undefined;
  const rejections: string[] = [];

  const server = createSdkMcpServer({
    name: 'l2',
    version: '1.0.0',
    instructions: `Research for leg ${leg.leg_id} only. Findings go through write_research, never into your reply.`,
    tools: [
      tool(
        'write_research',
        'Record a batch of findings for this leg. Use a short distinct topic slug per call so batches do not collide. Every finding carries source, as_of and a per-day confidence.',
        researchBatchSchema.shape,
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
      allowedTools: ['WebSearch', 'WebFetch', 'mcp__l2__write_research'],
      settingSources: [],
      permissionMode: 'bypassPermissions',
      maxTurns: MAX_TURNS_PER_CALL,
      maxBudgetUsd: Math.min(LIMITS.perCallBudgetUsd, budgetUsd),
    },
  });

  let costUsd = 0;
  let subtype = '';
  let resultText = '';
  for await (const message of run) {
    if (message.type === 'result') {
      subtype = message.subtype;
      costUsd = message.total_cost_usd ?? 0;
      resultText = 'result' in message ? String(message.result ?? '') : '';
    }
  }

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
    value: { legId: leg.leg_id, branch, batches, findings, resolvedLaundry, rejections },
    costUsd,
  };
}

export async function runL2(
  store: TripStore,
  tripId: string,
): Promise<[StageResult<LegResult[]>, StageResult<LegResult[]>]> {
  const trip = store.get<Trip>(metaKey(tripId));
  if (!trip) throw new Error('L2: no trip in state. L1 must run first.');
  const legs = readLegs(store, tripId);
  if (legs.length === 0) throw new Error('L2: no legs in trip state. L1 must run first.');

  const today = new Date().toISOString().slice(0, 10);

  // Both branches and every leg go into one pool, so L2.0 and L2.1 are genuinely
  // concurrent rather than one branch after the other.
  const jobs = legs.flatMap((leg) =>
    (['L2.0', 'L2.1'] as Branch[]).map((branch) => ({ leg, branch })),
  );

  console.log(describeLimits(LIMITS, jobs.length));

  const failures: string[] = [];
  const outcome = await runPool(
    jobs.map(
      (j) => (budgetLeft: number) =>
        researchOneLeg(store, tripId, trip, j.leg, j.branch, today, budgetLeft),
    ),
    LIMITS,
    (index, error) => {
      // Partial failure: proceed with what returned, log what did not.
      const j = jobs[index]!;
      const message = error instanceof Error ? error.message : String(error);
      failures.push(`${j.branch} ${j.leg.leg_id}: ${message}`);
      console.error(`  [${j.branch}] ${j.leg.leg_id} failed: ${message.slice(0, 160)}`);
    },
  );

  if (outcome.skipped > 0) {
    console.error(
      `  [L2] ${outcome.skipped} call(s) never started: the $${LIMITS.totalBudgetUsd} total budget was reached.`,
    );
  }

  const done = outcome.results.filter((r): r is LegResult => r !== undefined);
  const summarise = (b: Branch): StageResult<LegResult[]> => {
    const rows = done.filter((r) => r.branch === b);
    return {
      stage: b,
      stubbed: false,
      keysWritten: rows.flatMap((r) => Array.from({ length: r.batches }, () => `${r.legId}:${b}`)),
      output: rows,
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
