/**
 * L5 — iterate with the traveller. REAL.
 *
 * A conversation over the finished plan. One main-agent loop that reads the
 * plan, asks rationed questions, and records what the person decides.
 *
 * What is enforced in code rather than asked for in the prompt:
 *   - one question per call, because the tool takes one question
 *   - a question already asked is never re-asked; the handler returns the
 *     recorded answer instead
 *   - a question budget, counted here and refused past the limit
 *   - a decision must carry reasoning, or the schema rejects it
 *
 * The system prompt is src/prompts/l5-iterate.md. Edit the markdown, not this.
 */

import { createSdkMcpServer, query, tool } from '@anthropic-ai/claude-agent-sdk';
import { z } from 'zod';
import { askUserToolShape, decisionToolShape, openStatementToolShape } from '../schemas.js';
import { loadPrompt } from '../prompts.js';
import { stageEnv } from './env.js';
import { watchdog } from './watchdog.js';
import { budgetFor, stoppedBy } from './limits.js';
import type { StageLimits } from './limits.js';
import { askUser, recordDecision, recordOpenStatement } from '../tools/handlers.js';
import type { Asker } from '../tools/handlers.js';
import { questionKey, tripPrefix } from '../store/keys.js';
import type { TripStore } from '../store/store.js';
import type { Decision, ProfileEntry, Question, StageResult } from '../types.js';
import { renderPlan } from '../l5/render.js';
import { loadWardrobe } from './l4.js';
import type { L4Output } from './l4.js';

const MODEL = 'claude-opus-5';
const MAX_TURNS = 40;
const MAX_BUDGET_USD = 4;

/** Rationed, and the ration is visible to the model. Spec section 16 leaves the number open. */
export const QUESTION_BUDGET = 6;

function text(t: string) {
  return { content: [{ type: 'text' as const, text: t }] };
}
function errorText(t: string) {
  return { content: [{ type: 'text' as const, text: t }], isError: true };
}

export interface L5Output {
  /** The plan as rendered for the person. */
  report: string;
  /** What the model said at the end, in its own words. */
  narrative: string;
  questionsAsked: number;
  /** Things volunteered that mapped to no target, recorded rather than dropped. */
  openStatements: number;
  decisions: Decision[];
  /** Answers given this session. What L6 reacts to. */
  answers: { question_id: string; question: string; answer: string }[];
}

export async function runL5(
  store: TripStore,
  tripId: string,
  profile: ProfileEntry[],
  match: L4Output,
  asker?: Asker,
  limits?: StageLimits,
): Promise<StageResult<L5Output>> {
  const report = renderPlan(store, tripId, profile, match);

  // No one to talk to. Render the plan and stop, rather than holding a
  // conversation with nobody.
  if (!asker) {
    return {
      stage: 'L5',
      stubbed: false,
      keysWritten: [],
      output: {
        report,
        narrative: '',
        questionsAsked: 0,
        openStatements: 0,
        decisions: [],
        answers: [],
      },
    };
  }

  const keysWritten: string[] = [];
  const answers: L5Output['answers'] = [];
  let questionsAsked = 0;
  let openStatements = 0;
  let toolCalls = 0;

  const server = createSdkMcpServer({
    name: 'l5',
    version: '1.0.0',
    instructions: 'Iterate on a finished plan with the person travelling. One question at a time.',
    // Never deferred behind tool search. See the note on the l2 server.
    alwaysLoad: true,
    tools: [
      tool(
        'read_plan',
        'The plan as the traveller sees it: legs, quantities with their basis, gaps by disposition, weight, escalations, decisions and open questions.',
        {
          include_profile: z
            .boolean()
            .optional()
            .describe(
              'Include the day-by-day attire profile. Long; ask for it only if a question turns on a specific day.',
            ),
        },
        async (args) => {
          toolCalls++;
          return text(
            renderPlan(store, tripId, profile, match, {
              includeProfile: args.include_profile === true,
            }),
          );
        },
      ),
      tool(
        'read_wardrobe',
        'What the traveller already owns, with weights and how replaceable or rentable each item is.',
        {},
        async () => {
          toolCalls++;
          const items = loadWardrobe();
          return text(
            items
              .map(
                (i) =>
                  `${i.item_id} | ${i.name} | ${i.weight_grams}g | own ${i.quantity_owned} | ${i.criticality}-tier | replace ${i.replaceable_locally} | rent ${i.rentable_locally}${i.contingency ? ' | contingency' : ''}`,
              )
              .join('\n'),
          );
        },
      ),
      tool(
        'ask_user',
        `Put ONE question to the traveller. Lead with the finding, then the question, then what the answer changes. Budget: ${QUESTION_BUDGET} questions for this session.`,
        askUserToolShape,
        async (args) => {
          toolCalls++;
          const id = (args as { question_id: string }).question_id;
          const already = store.get<Question>(questionKey(tripId, id));
          if (!already && questionsAsked >= QUESTION_BUDGET) {
            return errorText(
              `ask_user: the question budget of ${QUESTION_BUDGET} is spent. Say what is still unresolved and leave it with the traveller rather than asking again.`,
            );
          }
          // A person is slow on purpose. Suspend the liveness guard while they
          // answer -- silence here is the one kind we can account for.
          const resume = dog.pause();
          let r;
          try {
            r = await askUser(store, tripId, args, asker, 'L5');
          } finally {
            resume();
          }
          if (!r.ok) return errorText(r.error);
          keysWritten.push(...r.keysWritten);
          if (!already) questionsAsked++;
          if (r.answer) {
            answers.push({ question_id: id, question: (args as { question: string }).question, answer: r.answer });
            return text(`Answer: ${r.answer}\nQuestions left: ${QUESTION_BUDGET - questionsAsked}`);
          }
          return text(
            `Deferred. Recorded so it is not re-asked, and you still cannot assume a value.\nQuestions left: ${QUESTION_BUDGET - questionsAsked}`,
          );
        },
      ),
      tool(
        'classify_statement',
        'What decision target a volunteered statement maps to, and what that target needs. Check here before recording, and use record_open_statement if nothing fits.',
        { statement: z.string().min(1).describe('What the traveller said, in their words.') },
        async (args) => {
          toolCalls++;
          const ids = loadWardrobe().map((i) => i.item_id);
          return text(
            [
              `Statement: ${args.statement}`,
              '',
              'The four targets, and what each needs:',
              '  leg_field         a fact about a leg. Needs field ("laundry_access"), leg_id, value.',
              '  gap_disposition   what to do about a short capability. Needs capability_needed,',
              '                    recommendation, and sourcing_window where the leg is part of it.',
              '  slot_assignment   which owned item answers a slot. Needs capability_needed and',
              '                    item_id, or item_id null for deliberately unfilled.',
              '  inventory_update  what they own changed. Needs item_id, action (acquired /',
              '                    no_longer_available / quantity_changed), quantity for a change,',
              '                    and for an acquired item the wardrobe does not know: attributes',
              '                    with name, category, weight_grams, criticality,',
              '                    replaceable_locally, rentable_locally and satisfies.',
              '',
              `Known item_ids: ${ids.join(', ')}`,
              '',
              'If none of these fits, call record_open_statement. Do not drop it and do not',
              'stretch it into a target it does not belong in.',
            ].join('\n'),
          );
        },
      ),
      tool(
        'record_open_statement',
        'Record something the traveller volunteered that maps to no decision target. It becomes an open question in the plan rather than being lost. Does not count against the question budget.',
        openStatementToolShape,
        async (args) => {
          toolCalls++;
          const r = recordOpenStatement(store, tripId, args);
          if (!r.ok) return errorText(r.error);
          keysWritten.push(...r.keysWritten);
          openStatements++;
          return text(r.summary);
        },
      ),
      tool(
        'record_decision',
        'Record something the traveller has decided, with their reasoning. A decision survives every later recomputation and is not re-litigated.',
        decisionToolShape,
        async (args) => {
          toolCalls++;
          const knownItemIds = new Set(loadWardrobe().map((i) => i.item_id));
          const r = recordDecision(store, tripId, args, knownItemIds);
          if (!r.ok) return errorText(r.error);
          keysWritten.push(...r.keysWritten);
          return text(r.summary);
        },
      ),
    ],
  });

  const w = match.weight;
  const task = [
    'The plan is finished and the traveller is looking at it. Work through it with them.',
    '',
    `Question budget: ${QUESTION_BUDGET}. Spend it on what research could not settle.`,
    '',
    w.over_capacity_grams > 0
      ? `The plan is OVER CAPACITY by ${w.over_capacity_grams} g once the gap list is bought. Say so, and by how much, before proposing anything.`
      : `Projected packed weight is ${w.projected_grams} g against a ${w.capacity_grams} g bag.`,
    match.escalations.length > 0
      ? `${match.escalations.length} required or A-tier item(s) are short of their quantity. Escalate rather than cutting them.`
      : '',
    match.laundry_conflicts.length > 0
      ? `${match.laundry_conflicts.length} laundry finding(s) contradict each other. The conservative value was used; say so.`
      : '',
    '',
    'Start by reading the plan. Then talk to them: what the numbers mean, what is',
    'worth deciding now, and what you need from them. Record what they decide.',
    '',
    'After every answer, check whether they said anything beyond the answer to the',
    'question you asked. People volunteer things. Classify each one and record it',
    'in its own right before you carry on.',
  ]
    .filter(Boolean)
    .join('\n');

  // Liveness guard: an unsettled query() used to hang the stage and let the
  // whole process exit 0 with nothing recorded. See watchdog.ts.
  const dog = watchdog('L5', undefined, limits?.signal);
  const run = query({
    prompt: task,
    options: {
      model: MODEL,
      systemPrompt: loadPrompt('L5'),
      mcpServers: { l5: server },
      // The surface. `allowedTools` is a PERMISSION allowlist -- the SDK says so:
      // "To restrict which tools are available, use the `tools` option instead."
      // Under permissionMode 'bypassPermissions' it auto-allows what is already
      // auto-allowed, so on its own it restricted nothing: the stages were
      // running on the full claude_code preset. `tools` is the lane.
      // L5 may spawn, but through its own tools, not the built-in Task.
      tools: [],
      allowedTools: [
        'mcp__l5__read_plan',
        'mcp__l5__read_wardrobe',
        'mcp__l5__ask_user',
        'mcp__l5__classify_statement',
        'mcp__l5__record_open_statement',
        'mcp__l5__record_decision',
      ],
      settingSources: [],
      // Only the server above: no claude.ai connectors. See the note in l2.ts.
      strictMcpConfig: true,
      // Hygiene: no parent session's socket, token or id. See env.ts.
      env: stageEnv(),
      abortController: dog.controller,
      permissionMode: 'bypassPermissions',
      maxTurns: MAX_TURNS,
      maxBudgetUsd: budgetFor(MAX_BUDGET_USD, limits, 'L5'),
    },
  });

  let costUsd = 0;
  let narrative = '';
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
        limits?.onSpend?.(costUsd, 'L5');
        turns = message.num_turns ?? 0;
        apiMs = message.duration_api_ms ?? 0;
        narrative = 'result' in message ? String(message.result ?? '') : '';
      }
    }
  } catch (err) {
    // The SDK throws its own "Operation aborted" from inside the loop, which
    // skips the check below and reports a cause that explains nothing.
    // Replace it with the one that names the stage and the threshold.
    if (dog.wedged) throw dog.wedged;
    if (limits?.signal?.aborted) throw stoppedBy(limits, 'L5');
    throw err;
  } finally {
    // Always: the timer is unref'd, but a live one still fires into a
    // finished stage and aborts a controller nobody is listening to.
    dog.stop();
  }
  if (dog.wedged) throw dog.wedged;

  if (toolCalls === 0 && costUsd === 0) {
    throw new Error(
      `L5 made no tool calls and cost nothing, which usually means the session is missing or expired. ${narrative.slice(0, 200)}`,
    );
  }
  if (subtype !== 'success') {
    console.error(`  [L5] ended "${subtype}" after ${toolCalls} tool calls.`);
  }

  const decisions = store
    .keys(`${tripPrefix(tripId)}#DECISION`)
    .map((k) => store.get<Decision>(k)!)
    .filter(Boolean);

  console.log(
    `  [L5] ${toolCalls} tool calls, $${costUsd.toFixed(4)}, ` +
      `${questionsAsked}/${QUESTION_BUDGET} questions asked, ${decisions.length} decision(s)` +
      (openStatements > 0 ? `, ${openStatements} open statement(s)` : ''),
  );

  return {
    stage: 'L5',
    stubbed: false,
    keysWritten,
    output: { report, narrative, questionsAsked, openStatements, decisions, answers },
    telemetry: { cost_usd: costUsd, tool_calls: toolCalls, turns, max_turns: MAX_TURNS, api_duration_ms: apiMs, max_gap_ms: dog.maxGapMs },
  };
}
