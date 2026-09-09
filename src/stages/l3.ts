/**
 * L3 — attire profile, day by day. REAL.
 *
 * One main-agent call against a strict schema, with both L2 branches reachable
 * in one context. Synthesis, not research and not matching.
 *
 * Wardrobe-agnostic by construction rather than by instruction:
 *   - the lane holds no wardrobe tool, so there is nothing to read
 *   - `capability_needed` is an EquipmentSlot enum, so a product name cannot be
 *     expressed at all
 *   - there is no quantity field anywhere in the payload, so a count cannot be
 *     stated even by accident
 *
 * The netting rule and day coverage are enforced in `write_profile`, so a
 * profile that asks for equipment the leg supplies is rejected with the day and
 * the slot named, and the model repairs it.
 *
 * The system prompt is src/prompts/l3-profile.md. Edit the markdown, not this.
 */

import { createSdkMcpServer, query, tool } from '@anthropic-ai/claude-agent-sdk';
import { z } from 'zod';
import { profileSchema } from '../schemas.js';
import { loadPrompt } from '../prompts.js';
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

export async function runL3(store: TripStore, tripId: string): Promise<StageResult<ProfileEntry[]>> {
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
  let entriesWritten: ProfileEntry[] = [];
  const rejections: string[] = [];

  const l3Tools = createSdkMcpServer({
    name: 'l3',
    version: '1.0.0',
    instructions: 'Synthesis for one trip. Research and itinerary in, capability slots out. No wardrobe.',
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
        profileSchema.shape,
        async (args) => {
          toolCalls++;
          const r = writeProfile(store, tripId, args);
          if (!r.ok) {
            rejections.push(r.error);
            return errorText(r.error);
          }
          wroteProfile = true;
          entriesWritten = (args as { entries: ProfileEntry[] }).entries;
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

  const run = query({
    prompt: task,
    options: {
      model: MODEL,
      systemPrompt: loadPrompt('L3'),
      mcpServers: { l3: l3Tools },
      // No wardrobe tool exists in this lane. That is the enforcement.
      allowedTools: ['mcp__l3__read_itinerary', 'mcp__l3__read_research', 'mcp__l3__write_profile'],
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
  void entriesWritten;
  return { stage: 'L3', stubbed: false, keysWritten: [profileKey(tripId)], output: stored };
}
