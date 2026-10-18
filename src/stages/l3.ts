/**
 * L3 — attire profile, day by day. REAL.
 *
 * One main-agent call against a strict schema, with both L2 branches reachable
 * in one context. Synthesis, not research and not matching.
 *
 * ## It was split per leg, measured, and put back
 *
 * Six calls through the pool, one per leg, on the France fixture against
 * identical research:
 *
 *   per leg   6m55s   $5.04   912 profile entries   14 gaps
 *   one call 10m51s   $3.51   714 profile entries   13 gaps
 *
 * 1.57x faster and 44% dearer. Six calls each re-pay the same fixed context —
 * system prompt, the 57-slot vocabulary, the itinerary and research reads — and
 * no prompt cache hit between them: the three second-wave calls came in 0.4%
 * under the first three, which is noise. The SDK can declare a cacheable
 * prefix (`systemPrompt` as an array around SYSTEM_PROMPT_DYNAMIC_BOUNDARY)
 * and this passes a plain string, so none was declared — but the largest fixed
 * block, the slot vocabulary, sits in the task message rather than the system
 * prompt, so caching it would mean moving it first.
 *
 * The extra 198 entries were generation paid for and discarded: L4 turned them
 * into exactly one more gap, `meals: buy_en_route` on a self-catering week.
 * Nothing was lost in either direction — every slot and every gap from one
 * call survived in six.
 *
 * The resilience argument for splitting went away with the liveness guard
 * below: a single call that wedges now throws and is retried by its caller,
 * instead of hanging the stage and letting the process exit 0.
 *
 * The per-leg implementation is commit 37eb07c, with `validateLegProfile` and
 * its tests. Cited by hash rather than by branch: the commit is an ancestor of
 * main and cannot move, where a branch name is local to whoever made it and
 * can be deleted or repointed without anything here noticing.
 *
 *     git show 37eb07c
 *
 * Longer trips, a cheaper model, or moving the vocabulary into a cacheable
 * prefix would all move the trade.
 *
 * The system prompt is src/prompts/l3-profile.md. Edit the markdown, not this.
 */

import { createSdkMcpServer, query, tool } from '@anthropic-ai/claude-agent-sdk';
import { z } from 'zod';
import { profileToolShape } from '../schemas.js';
import { loadPrompt } from '../prompts.js';
import { stageEnv } from './env.js';
import { L3_IDLE_TIMEOUT_MS, watchdog } from './watchdog.js';
import { budgetFor, stoppedBy } from './limits.js';
import type { StageLimits } from './limits.js';
import { writeProfile } from '../tools/handlers.js';
import { isDayKey, isLegKey, legsPrefix, metaKey, profileKey } from '../store/keys.js';
import type { TripStore } from '../store/store.js';
import type { Day, Leg, ProfileEntry, ResearchFinding, StageResult, Trip } from '../types.js';
import { EQUIPMENT_SLOTS, SLOT_DEFS } from '../types.js';

const MAX_TURNS = 30;
const MAX_BUDGET_USD = 6;
const MODEL = 'claude-opus-5';

function text(t: string) {
  return { content: [{ type: 'text' as const, text: t }] };
}
function errorText(t: string) {
  return { content: [{ type: 'text' as const, text: t }], isError: true };
}

function slotReference(): string {
  return EQUIPMENT_SLOTS.map((s) => `  ${s} - ${SLOT_DEFS[s].label}`).join('\n');
}

export async function runL3(
  store: TripStore,
  tripId: string,
  limits?: StageLimits,
): Promise<StageResult<ProfileEntry[]>> {
  const trip = store.get<Trip>(metaKey(tripId));
  if (!trip) throw new Error('L3: no trip in state. L1 must run first.');

  const legs = store.keys(legsPrefix(tripId)).filter(isLegKey).map((k) => store.get<Leg>(k)!)
    .sort((a, b) => a.start_date.localeCompare(b.start_date));
  const days = store.keys(legsPrefix(tripId)).filter(isDayKey).map((k) => store.get<Day>(k)!)
    .sort((a, b) => a.date.localeCompare(b.date));
  if (days.length === 0) throw new Error('L3: no days in trip state.');

  const researchKeys = store.keys(legsPrefix(tripId)).filter((k) => k.includes('#RESEARCH#'));

  let wroteProfile = false;
  let toolCalls = 0;
  const rejections: string[] = [];

  const l3Tools = createSdkMcpServer({
    name: 'l3',
    version: '1.0.0',
    instructions: 'Synthesis for one trip. Research and itinerary in, capability slots out. No wardrobe.',
    // Never deferred behind tool search. See the note on the l2 server.
    alwaysLoad: true,
    tools: [
      tool(
        'read_itinerary',
        'The trip, its legs and every day. Read this before writing anything.',
        { leg_id: z.string().optional().describe('Limit to one leg. Omit for the whole trip.') },
        async (args) => {
          toolCalls++;
          const wanted = args.leg_id ? legs.filter((l) => l.leg_id === args.leg_id) : legs;
          const ids = new Set(wanted.map((l) => l.leg_id));
          return text(
            JSON.stringify(
              {
                trip: {
                  traveller: trip.traveller,
                  work: trip.work,
                  pattern: trip.pattern,
                  scopeFlags: trip.scopeFlags,
                },
                legs: wanted,
                days: days.filter((d) => ids.has(d.leg_id)),
              },
              null,
              1,
            ),
          );
        },
      ),
      tool(
        'read_research',
        'Findings for ONE leg, from L2.0 conditions and L2.1 logistics. Each carries source, as_of and a confidence. Call once per leg.',
        {
          // Required, not optional. A real research set is a few hundred
          // findings, and returning all of them in one tool result is a
          // hundred-kilobyte turn that costs more memory than the whole rest of
          // the stage. One leg at a time also matches how the profile is built.
          leg_id: z.string().describe('The leg to read. One per call.'),
        },
        async (args) => {
          toolCalls++;
          const batches = researchKeys
            .map((k) => store.get<{ leg_id: string; topic: string; as_of: string; findings: ResearchFinding[] }>(k)!)
            .filter((b) => b.leg_id === args.leg_id);
          if (batches.length === 0) {
            return text(
              `No research on file for ${args.leg_id}. Apply documented defaults for its climate band and mark every entry low confidence.`,
            );
          }
          // Compact. The shape is already known from the schema; what the model
          // needs is the content, the regime and the confidence.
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
          return text([`${lines.length} findings for ${args.leg_id}:`, ...lines].join('\n'));
        },
      ),
      tool(
        'write_profile',
        'The whole profile, every day at once. Rejected unless every day has at least one entry and nothing asks for equipment its leg already supplies.',
        profileToolShape,
        async (args) => {
          toolCalls++;
          const r = writeProfile(store, tripId, args);
          if (!r.ok) {
            rejections.push(r.error);
            return errorText(r.error);
          }
          wroteProfile = true;
          return text(`Written. ${r.summary}`);
        },
      ),
    ],
  });

  const task = [
    `Build the attire profile for trip "${tripId}": ${legs.length} legs, ${days.length} days.`,
    '',
    'Read the itinerary first, then call read_research once per leg. Then call',
    'write_profile once, with entries for every day of the trip, transit days',
    'included.',
    '',
    'capability_needed must be one of these slots exactly:',
    slotReference(),
    '',
    'Subtract each leg\'s equipment_provided_on_site before generating anything for',
    'a day of that leg. The tool rejects the whole profile if you do not, and names',
    'the day and the slot.',
    '',
    'There is no field for a product and no field for a count, by design. Slots',
    'describe function; how many to carry is arithmetic done later from laundry',
    'access.',
  ].join('\n');

  // Liveness guard: an unsettled query() used to hang the stage and let the
  // whole process exit 0 with nothing recorded. See watchdog.ts.
  // Longer than the others: the final write_profile is one message carrying
  // every entry for the trip, and 300s fired inside it. See watchdog.ts.
  const dog = watchdog('L3', L3_IDLE_TIMEOUT_MS, limits?.signal);
  const run = query({
    prompt: task,
    options: {
      model: MODEL,
      systemPrompt: loadPrompt('L3'),
      mcpServers: { l3: l3Tools },
      // No wardrobe tool exists in this lane. That is the enforcement.
      // The surface. `allowedTools` is a PERMISSION allowlist -- the SDK says so:
      // "To restrict which tools are available, use the `tools` option instead."
      // Under permissionMode 'bypassPermissions' it auto-allows what is already
      // auto-allowed, so on its own it restricted nothing: the stages were
      // running on the full claude_code preset. `tools` is the lane.
      // [] is what actually keeps L3 away from the wardrobe. With the preset it
      // had Read and Bash and could have opened specs/wardrobe.json directly.
      tools: [],
      allowedTools: ['mcp__l3__read_itinerary', 'mcp__l3__read_research', 'mcp__l3__write_profile'],
      settingSources: [],
      // Only the server above: no claude.ai connectors. See the note in l2.ts.
      strictMcpConfig: true,
      // Hygiene: no parent session's socket, token or id. See env.ts.
      env: stageEnv(),
      abortController: dog.controller,
      permissionMode: 'bypassPermissions',
      maxTurns: MAX_TURNS,
      maxBudgetUsd: budgetFor(MAX_BUDGET_USD, limits, 'L3'),
    },
  });

  let costUsd = 0;
  let resultText = '';
  let subtype = '';
  let turns = 0;
  let apiMs = 0;
  try {
    for await (const message of run) {
      // Proof of life. Silence, not elapsed time, is what the guard measures.
      dog.tick();
      if (message.type === 'result') {
        subtype = message.subtype;
        costUsd = message.total_cost_usd ?? 0;
        // As soon as it is known, not at the end of the stage: a caller
        // settling a budget cannot wait for a return that an abort will
        // never reach.
        limits?.onSpend?.(costUsd, 'L3');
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
    if (limits?.signal?.aborted) throw stoppedBy(limits, 'L3');
    throw err;
  } finally {
    // Always: the timer is unref'd, but a live one still fires into a
    // finished stage and aborts a controller nobody is listening to.
    dog.stop();
  }
  if (dog.wedged) throw dog.wedged;

  if (toolCalls === 0 && costUsd === 0) {
    throw new Error(
      'L3 made no tool calls and cost nothing, which usually means the Claude Code session is missing or expired. ' +
        `Run "claude login". Result text: ${resultText.slice(0, 300)}`,
    );
  }
  if (!wroteProfile) {
    throw new Error(
      `L3 finished without a successful write_profile call. ${rejections.length} rejection(s). ` +
        `Last: ${rejections[rejections.length - 1] ?? resultText.slice(0, 300)}`,
    );
  }
  if (subtype !== 'success') {
    throw new Error(`L3 ended with subtype "${subtype}". ${resultText.slice(0, 300)}`);
  }

  // Re-read rather than trusting what the call said it wrote.
  const stored = store.get<ProfileEntry[]>(profileKey(tripId));
  if (!stored || stored.length === 0) throw new Error('L3: no PROFILE key in trip state after the run.');
  const covered = new Set(stored.map((e) => e.day_id));
  if (covered.size !== days.length) {
    throw new Error(`L3 covered ${covered.size} of ${days.length} days. write_profile should have caught this.`);
  }

  console.log(
    `  [L3] ${toolCalls} tool calls, $${costUsd.toFixed(4)}, ` +
      `${stored.length} entries over ${covered.size} days` +
      (rejections.length > 0 ? `, ${rejections.length} rejected attempt(s)` : ''),
  );
  return {
    stage: 'L3',
    stubbed: false,
    keysWritten: [profileKey(tripId)],
    output: stored,
    telemetry: { cost_usd: costUsd, tool_calls: toolCalls, turns, max_turns: MAX_TURNS, api_duration_ms: apiMs, max_gap_ms: dog.maxGapMs },
  };
}
