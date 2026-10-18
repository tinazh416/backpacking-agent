/**
 * L6 — the re-plan loop. REAL.
 *
 * The five stages produce a plan. L6 is what makes the system respond to the
 * plan being wrong. Spec section 8a.
 *
 * Each pass: read the traveller's response and the current state, work out what
 * it invalidated, choose the smallest set of stages that has to run again, drop
 * the affected keys, re-run, repeat.
 *
 * The model owns the decide step, and that is the point. There is no table from
 * responses to stage sets: the dependency graph is real but the mapping from an
 * arbitrary sentence into it is not enumerable. The test is the same as L2's --
 * if you can predict which stages a given correction will re-run, this is a
 * script with a model inside it.
 *
 * What the model does NOT own is whether a key may be dropped. Write-once,
 * append-only and human-authored keys are refused in code, and the refusal is
 * handed back as a repair instruction.
 *
 * Not a subagent and it does not spawn. It re-invokes existing stage
 * entrypoints through a callback the orchestrator supplies.
 */

import { createSdkMcpServer, query, tool } from '@anthropic-ai/claude-agent-sdk';
import { z } from 'zod';
import { loadPrompt } from '../prompts.js';
import { stageEnv } from './env.js';
import { watchdog } from './watchdog.js';
import { budgetFor, stoppedBy } from './limits.js';
import type { StageLimits } from './limits.js';
import {
  applyInvalidation,
  EFFECT_NOTES,
  effectsForTopic,
  planInvalidation,
} from '../l6/invalidate.js';
import type { ReplanStage } from '../l6/invalidate.js';
import { classify } from '../store/keys.js';
import type { TripStore } from '../store/store.js';
import type { StageResult } from '../types.js';

// Sonnet, not Opus: on claude-opus-5 every L6 call was refused by the API
// safeguards as [reasoning_extraction], a false positive. The other stages
// stay on Opus.
const MODEL = 'claude-sonnet-5';
const MAX_TURNS = 20;
const MAX_BUDGET_USD = 3;

/** The loop terminates on the person, but not without a ceiling. */
export const MAX_PASSES = 3;

function text(t: string) {
  return { content: [{ type: 'text' as const, text: t }] };
}
function errorText(t: string) {
  return { content: [{ type: 'text' as const, text: t }], isError: true };
}

export interface ReplanTrigger {
  question: string;
  answer: string;
}

/** Supplied by the orchestrator. L6 calls stages, it does not import them. */
/** What a re-plan pass actually did, as against what it was asked to do. */
export interface ReplanResult {
  /** What to tell the model, including what was not run and why. */
  summary: string;
  /**
   * Stages that really executed.
   *
   * Separate from the set that was planned because they are not the same, and
   * reporting the plan as the outcome is how a pass that ran L4 alone came to
   * be written up as having re-run L4 and L5.
   */
  ran: ReplanStage[];
  /** The recomposed plan, when L5 was in the set and there was a plan to compose. */
  plan?: string;
}

export type StageRunner = (stages: ReplanStage[]) => Promise<ReplanResult>;

export interface L6Pass {
  reasoning: string;
  /** What the invalidation plan said this change reaches. */
  stages: ReplanStage[];
  /** What the runner actually re-ran. A subset of `stages`, and often smaller. */
  ran: ReplanStage[];
  keysDropped: number;
  refused: number;
}

export interface L6Output {
  passes: L6Pass[];
  /**
   * The plan as it stands after the last pass, when a pass recomposed it.
   *
   * The caller's own copy was composed by L5, before the correction that
   * started this loop, so showing it after a re-plan shows the traveller the
   * numbers their answer has just changed.
   */
  plan?: string;
  /** Why the loop stopped. */
  stopped: string;
}

export async function runL6(
  store: TripStore,
  tripId: string,
  triggers: ReplanTrigger[],
  rerun: StageRunner,
  limits?: StageLimits,
): Promise<StageResult<L6Output>> {
  const passes: L6Pass[] = [];
  // The plan as the last pass left it, when a pass recomposed one.
  let replanned: string | undefined;

  if (triggers.length === 0) {
    // A real stop condition, and the commonest one: nothing the traveller said
    // invalidated anything, so there is nothing to recompute.
    return {
      stage: 'L6',
      stubbed: false,
      keysWritten: [],
      output: { passes, stopped: 'no answers this session, so nothing was invalidated' },
    };
  }

  let stopped = `question budget and pass ceiling of ${MAX_PASSES} not reached`;
  let toolCalls = 0;
  let decided = false;

  const server = createSdkMcpServer({
    name: 'l6',
    version: '1.0.0',
    instructions: 'Decide what a correction invalidated and re-run only that.',
    // Never deferred behind tool search. See the note on the l2 server.
    alwaysLoad: true,
    tools: [
      tool(
        'classify_topic',
        'What a research topic touches, and therefore how far a change to it reaches. Check before deciding if you are unsure.',
        { topic: z.string().min(1) },
        async (args) => {
          toolCalls++;
          const e = effectsForTopic(args.topic);
          return text(
            `${args.topic} -> ${e.join(', ')}\n` +
              e.map((x) => `  ${x}: ${EFFECT_NOTES[x]}`).join('\n'),
          );
        },
      ),
      tool(
        'read_state_summary',
        'What is in trip state now, by key kind, with each key lifecycle. Read before deciding.',
        {},
        async () => {
          toolCalls++;
          const byLifecycle = new Map<string, string[]>();
          for (const key of store.keys()) {
            const l = classify(key);
            const bucket = byLifecycle.get(l) ?? [];
            bucket.push(key);
            byLifecycle.set(l, bucket);
          }
          const lines = [...byLifecycle].map(
            ([l, keys]) =>
              `${l}: ${keys.length} key(s)` +
              (l === 'regenerable' ? `\n  ${keys.join('\n  ')}` : ''),
          );
          return text(lines.join('\n'));
        },
      ),
      tool(
        'replan',
        'Say what changed and re-run what that reaches. Name the changed topics and the stages follow from what those topics touch; downstream stages are added automatically. Write-once, append-only and human-authored keys are refused.',
        {
          reasoning: z
            .string()
            .min(1)
            .describe('What the answers invalidated, and why this reaches where it does and no further.'),
          changed_topics: z
            .array(z.string())
            .default([])
            .describe(
              'Research topics whose content changed, e.g. logistics:laundry, logistics:inclusions, conditions:temperature. What a topic touches decides which stages run: laundry changes how many, inclusions change what the day needs at all.',
            ),
          invalidate_keys: z
            .array(z.string())
            .default([])
            .describe('Specific regenerable keys to drop. Those the chosen stages regenerate are dropped anyway.'),
        },
        async (args) => {
          toolCalls++;
          // No stage argument: naming a stage directly would be the reach
          // leaking back into the model, which is the whole thing
          // FINDING_EFFECTS exists to prevent. Topics in, stages computed.
          const plan = planInvalidation(
            store,
            [],
            args.invalidate_keys ?? [],
            args.changed_topics ?? [],
          );

          if (plan.stages.length === 0) {
            return errorText(
              'replan: nothing to re-run. Name at least one changed_topic -- that is the only way to ' +
                'select stages, because which stages a topic reaches is computed from the topic. ' +
                'If nothing the traveller said changed a topic, do not call replan at all: say so and stop. ' +
                'L1 is not re-runnable -- a change to the itinerary itself is a new trip -- and re-running ' +
                'research is a refresh under a new as_of, which is not something a re-plan does.',
            );
          }

          const dropped = applyInvalidation(store, plan);
          const outcome = await rerun(plan.stages);
          const summary = outcome.summary;
          if (outcome.plan !== undefined) replanned = outcome.plan;

          passes.push({
            reasoning: args.reasoning,
            stages: plan.stages,
            ran: outcome.ran,
            keysDropped: dropped,
            refused: plan.refused.length,
          });
          decided = true;

          const effectText =
            plan.effects.length > 0
              ? '\n\nHow those topics were classified:\n' +
                plan.effects
                  .map((e) => `  ${e.topic} -> ${e.effects.join(', ')}`)
                  .join('\n')
              : '';

          const refusalText =
            plan.refused.length > 0
              ? '\n\nRefused, and they stay as they are:\n' +
                plan.refused.map((r) => `  ${r.key}: ${r.reason}`).join('\n')
              : '';

          return text(
            `Re-ran ${plan.stages.join(', ')}. ${dropped} key(s) dropped and regenerated.\n\n${summary}${effectText}${refusalText}`,
          );
        },
      ),
    ],
  });

  const task = [
    'The traveller has answered some questions about the plan. Work out what those',
    'answers made stale, and re-run only that.',
    '',
    'What they said:',
    ...triggers.map((t) => `  Q: ${t.question}\n  A: ${t.answer}`),
    '',
    'Read the state summary, then call replan once, naming the topics whose content',
    'actually changed. What those topics touch decides which stages run -- you do',
    'not have to work the stage list out yourself, and usually should not.',
    '',
    'If nothing they said invalidates anything, do not call replan. Say so instead.',
    'Re-running everything is always correct and always wasteful; deciding what can',
    'be reused is the whole job.',
  ].join('\n');

  // Liveness guard: an unsettled query() used to hang the stage and let the
  // whole process exit 0 with nothing recorded. See watchdog.ts.
  const dog = watchdog('L6', undefined, limits?.signal);
  const run = query({
    prompt: task,
    options: {
      model: MODEL,
      systemPrompt: loadPrompt('L6'),
      mcpServers: { l6: server },
      // The surface. `allowedTools` is a PERMISSION allowlist -- the SDK says so:
      // "To restrict which tools are available, use the `tools` option instead."
      // Under permissionMode 'bypassPermissions' it auto-allows what is already
      // auto-allowed, so on its own it restricted nothing: the stages were
      // running on the full claude_code preset. `tools` is the lane.
      // L6 re-invokes stage entrypoints through replan. It never spawns.
      tools: [],
      allowedTools: [
        'mcp__l6__read_state_summary',
        'mcp__l6__classify_topic',
        'mcp__l6__replan',
      ],
      settingSources: [],
      // Only the server above: no claude.ai connectors. See the note in l2.ts.
      strictMcpConfig: true,
      // Hygiene: no parent session's socket, token or id. See env.ts.
      env: stageEnv(),
      abortController: dog.controller,
      permissionMode: 'bypassPermissions',
      maxTurns: MAX_TURNS,
      maxBudgetUsd: budgetFor(MAX_BUDGET_USD, limits, 'L6'),
    },
  });

  let costUsd = 0;
  let narrative = '';
  let turns = 0;
  let apiMs = 0;
  try {
    for await (const message of run) {
      // Proof of life. Silence, not elapsed time, is what the guard measures.
      dog.tick();
      if (message.type === 'result') {
        costUsd = message.total_cost_usd ?? 0;
        // As soon as it is known, not at the end of the stage: a caller
        // settling a budget cannot wait for a return that an abort will
        // never reach.
        limits?.onSpend?.(costUsd, 'L6');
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
    if (limits?.signal?.aborted) throw stoppedBy(limits, 'L6');
    throw err;
  } finally {
    // Always: the timer is unref'd, but a live one still fires into a
    // finished stage and aborts a controller nobody is listening to.
    dog.stop();
  }
  if (dog.wedged) throw dog.wedged;

  if (toolCalls === 0 && costUsd === 0) {
    throw new Error(
      `L6 made no tool calls and cost nothing, which usually means the session is missing or expired. ${narrative.slice(0, 200)}`,
    );
  }
  if (!decided) {
    stopped = `nothing was invalidated by the last response: ${narrative.slice(0, 200)}`;
  }

  console.log(
    `  [L6] ${toolCalls} tool calls, $${costUsd.toFixed(4)}, ${passes.length} re-plan pass(es)` +
      (passes.length > 0 ? `: ${passes.map((p) => p.stages.join('+')).join(' then ')}` : ''),
  );

  return {
    stage: 'L6',
    stubbed: false,
    keysWritten: [],
    output: { passes, stopped, ...(replanned === undefined ? {} : { plan: replanned }) },
    telemetry: { cost_usd: costUsd, tool_calls: toolCalls, turns, max_turns: MAX_TURNS, api_duration_ms: apiMs, max_gap_ms: dog.maxGapMs },
  };
}
