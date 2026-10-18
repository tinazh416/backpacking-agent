/**
 * L1 — trip text to legs and days. REAL.
 *
 * A single constrained call with a JSON schema, in the main agent, plus an
 * elicitation turn. Extraction, not research: the lane holds two tools and
 * neither reaches the web or the wardrobe.
 *
 * What the model decides: how the prose divides into legs, which activity types
 * each day carries, what a leg supplies, and what it needs to ask about.
 *
 * What code decides, because a prompt can be ignored and these produce wrong
 * answers rather than missing ones:
 *   - the closed vocabularies (Zod)
 *   - day coverage, leg contiguity, date alignment (write_itinerary)
 *   - that bag capacity, laundry preference and rental openness were asked
 *     rather than assumed (REQUIRED_ELICITATIONS)
 *
 * The system prompt is src/prompts/l1-extract.md. Edit the markdown, not this.
 */

import { createSdkMcpServer, query, tool } from '@anthropic-ai/claude-agent-sdk';
import { askUserToolShape, itineraryToolShape } from '../schemas.js';
import { loadPrompt } from '../prompts.js';
import { stageEnv } from './env.js';
import { watchdog } from './watchdog.js';
import { budgetFor, stoppedBy } from './limits.js';
import type { StageLimits } from './limits.js';
import { REQUIRED_ELICITATIONS, askUser, writeItinerary } from '../tools/handlers.js';
import type { Asker } from '../tools/handlers.js';
import { isDayKey, isLegKey, legsPrefix, metaKey, questionKey } from '../store/keys.js';
import type { TripStore } from '../store/store.js';
import type { Day, Itinerary, Leg, Question, StageResult, Trip } from '../types.js';
import { CLIMATE_BANDS, CLIMATE_BAND_NOTES, EQUIPMENT_SLOTS, SLOT_DEFS } from '../types.js';

export const TRIP_ID = 'france-2026';

/** Ceilings, so one prompt cannot become an unbounded run. */
const MAX_TURNS = 40;
/**
 * Overridable for measurement, same as L2. L1 must elicit bag capacity,
 * laundry preference and rental openness rather than defaulting them, so a
 * faster model that guesses any of the three fails regardless of its time.
 */
const L1_MODEL = process.env.PACKING_L1_MODEL ?? 'claude-opus-5';
const MAX_BUDGET_USD = 4;
const MODEL = 'claude-opus-5';

function text(t: string) {
  return { content: [{ type: 'text' as const, text: t }] };
}

function errorText(t: string) {
  return { content: [{ type: 'text' as const, text: t }], isError: true };
}

/** The slot vocabulary, rendered into the task so the model cannot guess at it. */
function slotReference(): string {
  return EQUIPMENT_SLOTS.map((s) => `  ${s} - ${SLOT_DEFS[s].label}`).join('\n');
}

/**
 * Climate bands with what each was learned from. Zod supplies the names; on its
 * own that is not enough to choose between neighbouring bands, and the first
 * real run put Annecy in cold_wet_windy when the evidence lists it by name
 * under cool_wet.
 */
function climateReference(): string {
  return CLIMATE_BANDS.map((b) => `  ${b} - ${CLIMATE_BAND_NOTES[b]}`).join('\n');
}

/**
 * What to say about the three fields that have no other source.
 *
 * They are usually asked mid-run, one ask_user call each. They can also arrive
 * with the request -- the web form collects all three and files them as
 * answered questions before the pipeline starts, because the traveller is
 * already there and a run should not open and then block on something that was
 * answerable up front.
 *
 * Either way write_itinerary checks the same QUESTION records, so this only
 * decides whether L1 spends three turns rediscovering answers already on file.
 * ask_user would return "already answered" for each; the turns are the cost.
 */
function elicitationTask(store: TripStore, tripId: string): string[] {
  const answers = REQUIRED_ELICITATIONS.map((r) => ({
    ...r,
    answer: store.get<Question>(questionKey(tripId, r.id)),
  }));
  const outstanding = answers.filter((a) => a.answer?.status !== 'answered');

  const onFile =
    answers.length === outstanding.length
      ? []
      : [
          'The traveller has already answered these, so do not ask again:',
          ...answers
            .filter((a) => a.answer?.status === 'answered')
            .map((a) => `  ${a.field}: ${a.answer!.answer}`),
          '',
        ];

  if (outstanding.length === 0) return onFile;

  return [
    ...onFile,
    `Ask about ${outstanding.length === 1 ? 'the one thing' : `the ${outstanding.length} things`} the description cannot tell you,`,
    'one at a time, using exactly these question_ids:',
    ...outstanding.map((r) => `  ${r.id}  ->  ${r.field}`),
    '',
  ];
}

function buildTask(store: TripStore, tripText: string, tripId: string, today: string): string {
  return [
    `Today is ${today}. Extract the itinerary for trip_id "${tripId}".`,
    '',
    'Trip description, verbatim:',
    '---',
    tripText.trim(),
    '---',
    '',
    ...elicitationTask(store, tripId),
    'Ask about anything else you genuinely cannot determine, one question per call.',
    '',
    'Then call write_itinerary once with the whole itinerary: the trip record, one',
    'leg per distinct base or block, and one day record per day including transit',
    'days. Legs must be contiguous and their durations must sum to the trip length.',
    '',
    'Choose climate_band from the evidence behind each value, not from the name:',
    climateReference(),
    '',
    'equipment_provided_on_site must use these slot names exactly:',
    slotReference(),
    '',
    'Do not state any quantity anywhere. Counts are arithmetic done later.',
  ].join('\n');
}

/**
 * Re-read the store rather than believing the run summary. A model call only
 * returns its final message, and the final message is not evidence.
 */
function readBack(store: TripStore, tripId: string): Itinerary {
  const trip = store.get<Trip>(metaKey(tripId));
  if (!trip) {
    throw new Error('L1 finished without writing an itinerary. No META key in trip state.');
  }
  const legs = store
    .keys(legsPrefix(tripId))
    .filter(isLegKey)
    .map((k) => store.get<Leg>(k)!)
    .sort((a, b) => a.start_date.localeCompare(b.start_date));
  const days = store
    .keys(legsPrefix(tripId))
    .filter(isDayKey)
    .map((k) => store.get<Day>(k)!)
    .sort((a, b) => a.date.localeCompare(b.date));

  if (days.length !== trip.duration_days) {
    throw new Error(
      `L1 wrote ${days.length} days for a ${trip.duration_days}-day trip. write_itinerary should have caught this.`,
    );
  }
  return { trip, legs, days };
}

export async function runL1(
  store: TripStore,
  tripText: string,
  tripId: string = TRIP_ID,
  asker?: Asker,
  limits?: StageLimits,
): Promise<StageResult<Itinerary>> {
  if (!asker) {
    throw new Error(
      'L1 needs an asker: bag capacity, laundry preference and rental openness are elicited, not defaulted.',
    );
  }

  // META, LEG and DAY are write-once, so a trip that already has an itinerary
  // cannot be given another one. Discovering that inside the model call costs a
  // conversation, the traveller's time on questions already answered, and a few
  // dollars, to arrive at a rejection no payload can clear. Hand back what is on
  // disk instead; a re-run of the same fixture is then idempotent rather than
  // wedged.
  if (store.has(metaKey(tripId))) {
    const existing = readBack(store, tripId);
    console.log(
      `  [L1] ${tripId} already has an itinerary on disk: ${existing.legs.length} legs, ${existing.days.length} days. Not re-extracting.`,
    );
    console.log(
      `       META/LEG/DAY are write-once. To extract again, delete state/${tripId}.json or run under a different trip id.`,
    );
    return { stage: 'L1', stubbed: false, keysWritten: [], output: existing };
  }

  const keysWritten: string[] = [];
  let wroteItinerary = false;
  let toolCalls = 0;

  const l1Tools = createSdkMcpServer({
    name: 'l1',
    version: '1.0.0',
    instructions: 'Extraction and elicitation for one trip. No research, no wardrobe.',
    // Never deferred behind tool search. See the note on the l2 server.
    alwaysLoad: true,
    tools: [
      tool(
        'ask_user',
        'Put one question to the traveller and get their answer. One question per call, never batched. Lead with the finding, then the question, then what the answer changes.',
        askUserToolShape,
        async (args) => {
          toolCalls++;
          // A person is slow on purpose. Silence while they answer is not the
          // subprocess being dead, and it is the one case we can tell apart.
          const resume = dog.pause();
          let r;
          try {
            r = await askUser(store, tripId, args, asker, 'L1');
          } finally {
            resume();
          }
          if (!r.ok) return errorText(r.error);
          keysWritten.push(...r.keysWritten);
          return text(
            r.answer === null || r.answer === undefined
              ? 'Deferred. Recorded so it is not re-asked. You still cannot assume a value for this.'
              : `Answer: ${r.answer}`,
          );
        },
      ),
      tool(
        'write_itinerary',
        'Write the complete itinerary: trip record, legs, and one day record per day. Call once. Rejected unless legs are contiguous, the day count matches the trip length, and the three required questions were asked.',
        itineraryToolShape,
        async (args) => {
          toolCalls++;
          const r = writeItinerary(store, tripId, args);
          if (!r.ok) return errorText(r.error);
          keysWritten.push(...r.keysWritten);
          wroteItinerary = true;
          return text(`Written. ${r.summary}`);
        },
      ),
    ],
  });

  const today = new Date().toISOString().slice(0, 10);
  // Liveness guard: an unsettled query() used to hang the stage and let the
  // whole process exit 0 with nothing recorded. See watchdog.ts.
  const dog = watchdog('L1', undefined, limits?.signal);
  const run = query({
    prompt: buildTask(store, tripText, tripId, today),
    options: {
      model: L1_MODEL,
      systemPrompt: loadPrompt('L1'),
      mcpServers: { l1: l1Tools },
      // The lane. L1 cannot reach research or the wardrobe because those tools
      // are absent, not because a prompt asked it not to.
      // The surface. `allowedTools` is a PERMISSION allowlist -- the SDK says so:
      // "To restrict which tools are available, use the `tools` option instead."
      // Under permissionMode 'bypassPermissions' it auto-allows what is already
      // auto-allowed, so on its own it restricted nothing: the stages were
      // running on the full claude_code preset. `tools` is the lane.
      // [] removes every built-in. The MCP tools below are not built-ins and stay.
      tools: [],
      allowedTools: ['mcp__l1__ask_user', 'mcp__l1__write_itinerary'],
      // Isolation: no filesystem settings and no CLAUDE.md. This repo's
      // CLAUDE.md is about building the system, not about planning a trip.
      settingSources: [],
      // Only the server above: no claude.ai connectors. See the note in l2.ts.
      strictMcpConfig: true,
      // Hygiene: no parent session's socket, token or id. See env.ts.
      env: stageEnv(),
      abortController: dog.controller,
      permissionMode: 'bypassPermissions',
      maxTurns: MAX_TURNS,
      maxBudgetUsd: budgetFor(MAX_BUDGET_USD, limits, 'L1'),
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
        limits?.onSpend?.(costUsd, 'L1');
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
    // Before the generic rethrow: the caller stopping the run is not a failure
    // of the run, and only the reason it set can say which it was.
    if (limits?.signal?.aborted) throw stoppedBy(limits, 'L1');
    throw err;
  } finally {
    // Always: the timer is unref'd, but a live one still fires into a
    // finished stage and aborts a controller nobody is listening to.
    dog.stop();
  }
  if (dog.wedged) throw dog.wedged;

  // SETUP.md: a missing or expired session returns success with a zero cost and
  // the auth error buried in the result text. Treat that as the failure it is.
  if (toolCalls === 0 && costUsd === 0) {
    throw new Error(
      'L1 made no tool calls and cost nothing, which usually means the Claude Code session is missing or expired. ' +
        `Run "claude login" and try again. Result text: ${resultText.slice(0, 300)}`,
    );
  }
  if (subtype !== 'success') {
    throw new Error(`L1 ended with subtype "${subtype}". ${resultText.slice(0, 300)}`);
  }
  if (!wroteItinerary) {
    throw new Error(
      `L1 finished without a successful write_itinerary call. ${resultText.slice(0, 300)}`,
    );
  }

  const itinerary = readBack(store, tripId);
  console.log(`  [L1] ${toolCalls} tool calls, $${costUsd.toFixed(4)}`);
  return {
    stage: 'L1',
    stubbed: false,
    keysWritten,
    output: itinerary,
    telemetry: { cost_usd: costUsd, tool_calls: toolCalls, turns, max_turns: MAX_TURNS, api_duration_ms: apiMs, max_gap_ms: dog.maxGapMs },
  };
}
