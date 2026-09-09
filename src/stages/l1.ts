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
import { askUserSchema, itinerarySchema } from '../schemas.js';
import { loadPrompt } from '../prompts.js';
import { REQUIRED_ELICITATIONS, askUser, writeItinerary } from '../tools/handlers.js';
import type { Asker } from '../tools/handlers.js';
import { isDayKey, isLegKey, legsPrefix, metaKey } from '../store/keys.js';
import type { TripStore } from '../store/store.js';
import type { Day, Itinerary, Leg, StageResult, Trip } from '../types.js';
import { CLIMATE_BANDS, CLIMATE_BAND_NOTES, EQUIPMENT_SLOTS, SLOT_DEFS } from '../types.js';

export const TRIP_ID = 'france-2026';

/** Ceilings, so one prompt cannot become an unbounded run. */
const MAX_TURNS = 40;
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

function buildTask(tripText: string, tripId: string, today: string): string {
  return [
    `Today is ${today}. Extract the itinerary for trip_id "${tripId}".`,
    '',
    'Trip description, verbatim:',
    '---',
    tripText.trim(),
    '---',
    '',
    'Ask about the three things the description cannot tell you, one at a time,',
    'using exactly these question_ids:',
    ...REQUIRED_ELICITATIONS.map((r) => `  ${r.id}  ->  ${r.field}`),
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
): Promise<StageResult<Itinerary>> {
  if (!asker) {
    throw new Error(
      'L1 needs an asker: bag capacity, laundry preference and rental openness are elicited, not defaulted.',
    );
  }

  const keysWritten: string[] = [];
  let wroteItinerary = false;
  let toolCalls = 0;

  const l1Tools = createSdkMcpServer({
    name: 'l1',
    version: '1.0.0',
    instructions: 'Extraction and elicitation for one trip. No research, no wardrobe.',
    tools: [
      tool(
        'ask_user',
        'Put one question to the traveller and get their answer. One question per call, never batched. Lead with the finding, then the question, then what the answer changes.',
        askUserSchema.shape,
        async (args) => {
          toolCalls++;
          const r = await askUser(store, tripId, args, asker, 'L1');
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
        itinerarySchema.shape,
        async (args) => {
          toolCalls++;
          const r = writeItinerary(store, args);
          if (!r.ok) return errorText(r.error);
          keysWritten.push(...r.keysWritten);
          wroteItinerary = true;
          return text(`Written. ${r.summary}`);
        },
      ),
    ],
  });

  const today = new Date().toISOString().slice(0, 10);
  const run = query({
    prompt: buildTask(tripText, tripId, today),
    options: {
      model: MODEL,
      systemPrompt: loadPrompt('L1'),
      mcpServers: { l1: l1Tools },
      // The lane. L1 cannot reach research or the wardrobe because those tools
      // are absent, not because a prompt asked it not to.
      allowedTools: ['mcp__l1__ask_user', 'mcp__l1__write_itinerary'],
      // Isolation: no filesystem settings and no CLAUDE.md. This repo's
      // CLAUDE.md is about building the system, not about planning a trip.
      settingSources: [],
      permissionMode: 'bypassPermissions',
      maxTurns: MAX_TURNS,
      maxBudgetUsd: MAX_BUDGET_USD,
    },
  });

  let costUsd = 0;
  let resultText = '';
  let subtype = '';

  for await (const message of run) {
    if (message.type === 'result') {
      subtype = message.subtype;
      costUsd = message.total_cost_usd ?? 0;
      resultText = 'result' in message ? String(message.result ?? '') : '';
    }
  }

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
  return { stage: 'L1', stubbed: false, keysWritten, output: itinerary };
}
