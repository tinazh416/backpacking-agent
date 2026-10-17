/**
 * L3 — attire profile, day by day. REAL.
 *
 * One call per leg, fanned out through the same bounded pool L2 uses, with
 * both research branches reachable in each call's context. Synthesis, not
 * research and not matching.
 *
 * ## Why per leg
 *
 * It was one call for the whole trip, and on the France fixture that was 651s
 * of an 810s run — 80% of the wall clock for a stage that does no web access.
 * Nothing in L3 needs to see leg 4 while producing leg 1:
 *
 *   - `capability_needed` is a closed EquipmentSlot enum, so two legs cannot
 *     name the same slot differently and there is no vocabulary to reconcile
 *   - profile entries are keyed by day, and every day belongs to exactly one
 *     leg, so the partition is disjoint
 *   - quantities are L4's, derived from laundry runs across legs — L3 emits no
 *     counts at all, so the one genuinely cross-leg calculation never touches
 *     this stage
 *
 * Netting is per leg by construction (`equipment_provided_on_site` is a leg
 * field), so splitting makes that rule narrower rather than looser: a call
 * only ever sees the equipment of the leg it is answering for.
 *
 * Spec §7 says L3 needs both L2 branches in one context. That is about
 * branches, not legs — each per-leg call still reads conditions and logistics
 * together for its own leg.
 *
 * ## Why entries come back instead of being written
 *
 * PROFILE is one trip-wide key, written invalidate-then-put. Six concurrent
 * `write_profile` calls would each drop the key and write their own share, and
 * the last one would win — silent data loss, not an error. So the per-leg tool
 * validates its leg and returns the entries; this file concatenates them and
 * writes once.
 *
 * That final write goes through `write_profile`, whose trip-wide coverage
 * check is the re-assert: it is the invariant that used to catch a missing
 * day, and splitting the stage would otherwise dissolve it into six checks
 * that each only see a sixth of the trip.
 *
 * ## Why a failed leg is not survivable
 *
 * L2 proceeds with what returned, because a leg with no research is a hole in
 * the evidence and the plan is still worth having. L3 is the opposite: a leg
 * with no profile is a hole in the *requirements*, and L4 would join against
 * it without complaining and produce a plan that is short rather than
 * incomplete. So a failed leg is retried once, and if full coverage still
 * cannot be asserted the stage fails rather than writing a short profile.
 *
 * The system prompt is src/prompts/l3-profile.md. Edit the markdown, not this.
 */

import { createSdkMcpServer, query, tool } from '@anthropic-ai/claude-agent-sdk';
import { profileToolShape } from '../schemas.js';
import { loadPrompt } from '../prompts.js';
import { stageEnv } from './env.js';
import { watchdog } from './watchdog.js';
import { validateLegProfile, writeProfile } from '../tools/handlers.js';
import { isDayKey, isLegKey, legKey, legsPrefix, metaKey, profileKey } from '../store/keys.js';
import type { TripStore } from '../store/store.js';
import type {
  CallTelemetry,
  Day,
  Leg,
  ProfileEntry,
  ResearchFinding,
  StageResult,
  Trip,
} from '../types.js';
import { EQUIPMENT_SLOTS, SLOT_DEFS } from '../types.js';
import { runPool } from '../l2/pool.js';
import type { PoolLimits } from '../l2/pool.js';

const MAX_TURNS = 30;
const MODEL = 'claude-opus-5';

/**
 * Per leg now, not per trip. Concurrency matches L2's: that ceiling was found
 * by running the fan-out rather than reasoned about, and nothing makes a
 * profile call safer to run wide than a research call.
 */
const LIMITS: PoolLimits = {
  spawnDepth: 0,
  concurrency: 3,
  perCallBudgetUsd: 2,
  totalBudgetUsd: 12,
};

function text(t: string) {
  return { content: [{ type: 'text' as const, text: t }] };
}
function errorText(t: string) {
  return { content: [{ type: 'text' as const, text: t }], isError: true };
}

function slotReference(): string {
  return EQUIPMENT_SLOTS.map((s) => `  ${s} - ${SLOT_DEFS[s].label}`).join('\n');
}

interface LegProfile {
  legId: string;
  entries: ProfileEntry[];
  toolCalls: number;
  rejections: string[];
  costUsd: number;
  turns: number;
  durationMs: number;
  apiMs: number;
  attempts: number;
}

/** One leg. Reads only its own leg's itinerary and research. */
async function profileOneLeg(
  store: TripStore,
  tripId: string,
  trip: Trip,
  leg: Leg,
  budgetUsd: number,
): Promise<{ value: LegProfile; costUsd: number }> {
  const startedMs = Date.now();
  const days = store
    .keys(legKey(tripId, leg.leg_id))
    .filter(isDayKey)
    .map((k) => store.get<Day>(k)!)
    .sort((a, b) => a.date.localeCompare(b.date));

  const researchKeys = store
    .keys(legKey(tripId, leg.leg_id))
    .filter((k) => k.includes('#RESEARCH#'));

  let toolCalls = 0;
  let entries: ProfileEntry[] = [];
  let wrote = false;
  const rejections: string[] = [];

  const server = createSdkMcpServer({
    name: 'l3',
    version: '1.0.0',
    instructions:
      'Synthesis for ONE leg. Its research and its days in, capability slots out. No wardrobe.',
    // Never deferred behind tool search. See the note on the l2 server.
    alwaysLoad: true,
    tools: [
      tool('read_itinerary', 'This leg and its days. Read this before writing anything.', {}, async () => {
        toolCalls++;
        return text(
          JSON.stringify(
            {
              trip: {
                traveller: trip.traveller,
                work: trip.work,
                pattern: trip.pattern,
                scopeFlags: trip.scopeFlags,
              },
              leg,
              days,
            },
            null,
            1,
          ),
        );
      }),
      tool(
        'read_research',
        'Findings for this leg, from L2.0 conditions and L2.1 logistics. Each carries source, as_of and a confidence.',
        {},
        async () => {
          toolCalls++;
          const batches = researchKeys.map(
            (k) =>
              store.get<{
                leg_id: string;
                topic: string;
                as_of: string;
                findings: ResearchFinding[];
              }>(k)!,
          );
          if (batches.length === 0) {
            return text(
              `No research on file for ${leg.leg_id}. Apply documented defaults for its climate band and mark every entry low confidence.`,
            );
          }
          const lines = batches.flatMap((b) =>
            b.findings.map((f) =>
              [
                f.day_id ?? 'leg',
                f.topic,
                `[${f.source} ${f.as_of} conf ${f.confidence}]`,
                f.finding,
                f.conflicts_with?.length ? `(conflicts: ${f.conflicts_with.join('; ')})` : '',
                f.resolves ? `(resolves ${f.resolves.field}=${f.resolves.value})` : '',
              ]
                .filter(Boolean)
                .join(' | '),
            ),
          );
          return text([`${lines.length} findings for ${leg.leg_id}:`, ...lines].join('\n'));
        },
      ),
      tool(
        'write_leg_profile',
        'This leg only, every one of its days at once. Rejected unless every day of this leg has at least one entry and nothing asks for equipment the leg already supplies.',
        profileToolShape,
        async (args) => {
          toolCalls++;
          const r = validateLegProfile(store, tripId, leg.leg_id, args);
          if (!r.ok) {
            rejections.push(r.error);
            return errorText(r.error);
          }
          wrote = true;
          entries = r.entries;
          return text(`Accepted. ${r.summary}`);
        },
      ),
    ],
  });

  const task = [
    `Build the attire profile for leg "${leg.leg_id}" of trip "${tripId}": ${days.length} days.`,
    '',
    'Read the itinerary, then the research, then call write_leg_profile once',
    'with entries for every day of THIS leg, transit days included. Other legs',
    'are covered by their own calls — do not generate entries for them.',
    '',
    'capability_needed must be one of these slots exactly:',
    slotReference(),
    '',
    "Subtract this leg's equipment_provided_on_site before generating anything.",
    'The tool rejects the batch if you do not, and names the day and the slot.',
    '',
    'There is no field for a product and no field for a count, by design. Slots',
    'describe function; how many to carry is arithmetic done later from laundry',
    'access.',
  ].join('\n');

  // Liveness guard: an unsettled query() used to hang the stage and let the
  // whole process exit 0 with nothing recorded. See watchdog.ts.
  const dog = watchdog(`L3 ${leg.leg_id}`);
  const run = query({
    prompt: task,
    options: {
      model: MODEL,
      systemPrompt: loadPrompt('L3'),
      mcpServers: { l3: server },
      // No wardrobe tool exists in this lane. That is the enforcement.
      // The surface. `allowedTools` is a PERMISSION allowlist -- the SDK says so:
      // "To restrict which tools are available, use the `tools` option instead."
      // Under permissionMode 'bypassPermissions' it auto-allows what is already
      // auto-allowed, so on its own it restricted nothing: the stages were
      // running on the full claude_code preset. `tools` is the lane.
      // [] is what actually keeps L3 away from the wardrobe. With the preset it
      // had Read and Bash and could have opened specs/wardrobe.json directly.
      tools: [],
      allowedTools: [
        'mcp__l3__read_itinerary',
        'mcp__l3__read_research',
        'mcp__l3__write_leg_profile',
      ],
      settingSources: [],
      // Only the server above: no claude.ai connectors. See the note in l2.ts.
      strictMcpConfig: true,
      // Hygiene: no parent session's socket, token or id. See env.ts.
      env: stageEnv(),
      abortController: dog.controller,
      permissionMode: 'bypassPermissions',
      maxTurns: MAX_TURNS,
      maxBudgetUsd: Math.min(LIMITS.perCallBudgetUsd, budgetUsd),
    },
  });

  let costUsd = 0;
  let subtype = '';
  let resultText = '';
  let turns = 0;
  let apiMs = 0;
  try {
    for await (const message of run) {
      // Proof of life. Silence, not elapsed time, is what the guard measures.
      dog.tick();
      if (message.type === 'result') {
        subtype = message.subtype;
        costUsd = message.total_cost_usd ?? 0;
        turns = message.num_turns ?? 0;
        apiMs = message.duration_api_ms ?? 0;
        resultText = 'result' in message ? String(message.result ?? '') : '';
      }
    }
  } finally {
    // Always: the timer is unref'd, but a live one still fires into a
    // finished stage and aborts a controller nobody is listening to.
    dog.stop();
  }
  if (dog.wedged) throw dog.wedged;
  const durationMs = Date.now() - startedMs;

  if (toolCalls === 0 && costUsd === 0) {
    throw new Error(
      `no tool calls and no cost, which usually means the session is missing or expired. ${resultText.slice(0, 160)}`,
    );
  }
  if (!wrote) {
    throw new Error(
      `ended "${subtype}" without an accepted write_leg_profile. ` +
        (rejections[rejections.length - 1] ?? resultText.slice(0, 200)),
    );
  }

  return {
    value: {
      legId: leg.leg_id,
      entries,
      toolCalls,
      rejections,
      costUsd,
      turns,
      durationMs,
      apiMs,
      attempts: 1,
    },
    costUsd,
  };
}

export async function runL3(store: TripStore, tripId: string): Promise<StageResult<ProfileEntry[]>> {
  const trip = store.get<Trip>(metaKey(tripId));
  if (!trip) throw new Error('L3: no trip in state. L1 must run first.');

  const legs = store
    .keys(legsPrefix(tripId))
    .filter(isLegKey)
    .map((k) => store.get<Leg>(k)!)
    .sort((a, b) => a.start_date.localeCompare(b.start_date));
  const days = store.keys(legsPrefix(tripId)).filter(isDayKey);
  if (days.length === 0) throw new Error('L3: no days in trip state.');
  if (legs.length === 0) throw new Error('L3: no legs in trip state.');

  console.log(`  [L3] ${legs.length} legs, ${days.length} days, ${LIMITS.concurrency} at a time`);

  const attempted = new Map<string, number>();
  const failures = new Map<string, string>();

  /**
   * One retry per leg, in place. A transient failure costs the whole stage
   * here — unlike L2, there is no shippable plan with a leg missing — so it is
   * worth one more call before giving up on it.
   */
  const withOneRetry =
    (leg: Leg) =>
    async (budgetLeft: number): Promise<{ value: LegProfile; costUsd: number }> => {
      let spent = 0;
      for (let attempt = 1; attempt <= 2; attempt++) {
        attempted.set(leg.leg_id, attempt);
        try {
          const r = await profileOneLeg(store, tripId, trip, leg, budgetLeft - spent);
          failures.delete(leg.leg_id);
          return { value: { ...r.value, attempts: attempt }, costUsd: spent + r.costUsd };
        } catch (err) {
          const message = err instanceof Error ? err.message : String(err);
          failures.set(leg.leg_id, message);
          if (attempt === 2) throw err;
          console.error(`  [L3] ${leg.leg_id} failed, retrying once: ${message.slice(0, 140)}`);
        }
      }
      throw new Error('unreachable');
    };

  const outcome = await runPool(
    legs.map((leg) => withOneRetry(leg)),
    LIMITS,
    (index, error) => {
      const leg = legs[index]!;
      const message = error instanceof Error ? error.message : String(error);
      failures.set(leg.leg_id, message);
      console.error(`  [L3] ${leg.leg_id} failed twice: ${message.slice(0, 160)}`);
    },
  );

  const done = outcome.results.filter((r): r is LegProfile => r !== undefined);

  const calls: CallTelemetry[] = legs.map((leg, index) => {
    const r = outcome.results[index];
    const failed = failures.get(leg.leg_id);
    return {
      leg_id: leg.leg_id,
      branch: 'L3',
      duration_ms: r?.durationMs ?? 0,
      api_duration_ms: r?.apiMs ?? 0,
      cost_usd: r?.costUsd ?? 0,
      turns: r?.turns ?? 0,
      max_turns: MAX_TURNS,
      // The analogues for a profile call: entries stand in for findings, and
      // one accepted batch is the whole leg.
      findings: r?.entries.length ?? 0,
      batches: r ? 1 : 0,
      batches_rejected: r?.rejections.length ?? 0,
      web_calls: 0,
      attempts: r?.attempts ?? attempted.get(leg.leg_id) ?? 0,
      ...(failed === undefined ? {} : { failed: failed.slice(0, 200) }),
    };
  });

  // Concatenate in leg order, then write once. Ordering is cosmetic — entries
  // are keyed by day — but a stable order makes two runs diffable.
  const entries = legs.flatMap((leg) => done.find((d) => d.legId === leg.leg_id)?.entries ?? []);

  // The re-assert. write_profile checks every day of the trip, which is the
  // invariant the single call used to provide; a short profile is rejected
  // here rather than silently joined against by L4.
  const written = writeProfile(store, tripId, { entries });
  if (!written.ok) {
    const lost = [...failures.entries()].map(([leg, why]) => `${leg}: ${why.slice(0, 120)}`);
    throw new Error(
      `L3 could not assert full coverage after ${legs.length} leg call(s). ${written.error}` +
        (lost.length > 0 ? ` Failed leg(s) — ${lost.join('; ')}` : ''),
    );
  }

  // Re-read rather than trusting what the call said it wrote.
  const stored = store.get<ProfileEntry[]>(profileKey(tripId));
  if (!stored || stored.length === 0) {
    throw new Error('L3: no PROFILE key in trip state after the run.');
  }

  const totalCost = done.reduce((n, r) => n + r.costUsd, 0);
  const retried = [...attempted.entries()].filter(([, n]) => n > 1).map(([leg]) => leg);
  console.log(
    `  [L3] ${done.length}/${legs.length} legs, ${stored.length} entries over ${days.length} days, ` +
      `$${totalCost.toFixed(4)}` +
      (retried.length > 0 ? `, retried ${retried.join(', ')}` : ''),
  );

  return {
    stage: 'L3',
    stubbed: false,
    keysWritten: [profileKey(tripId)],
    output: stored,
    telemetry: {
      cost_usd: totalCost,
      tool_calls: done.reduce((n, r) => n + r.toolCalls, 0),
      turns: done.reduce((n, r) => n + r.turns, 0),
      max_turns: MAX_TURNS,
      api_duration_ms: done.reduce((n, r) => n + r.apiMs, 0),
    },
    calls,
  };
}
