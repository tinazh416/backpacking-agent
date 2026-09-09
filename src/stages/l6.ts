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
import { applyInvalidation, planInvalidation, STAGES } from '../l6/invalidate.js';
import type { ReplanStage } from '../l6/invalidate.js';
import { classify } from '../store/keys.js';
import type { TripStore } from '../store/store.js';
import type { StageResult } from '../types.js';

const MODEL = 'claude-opus-5';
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
export type StageRunner = (stages: ReplanStage[]) => Promise<string>;

export interface L6Pass {
  reasoning: string;
  stages: ReplanStage[];
  keysDropped: number;
  refused: number;
}

export interface L6Output {
  passes: L6Pass[];
  /** Why the loop stopped. */
  stopped: string;
}

export async function runL6(
  store: TripStore,
  tripId: string,
  triggers: ReplanTrigger[],
  rerun: StageRunner,
): Promise<StageResult<L6Output>> {
  const passes: L6Pass[] = [];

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
    tools: [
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
        'Invalidate what the answers made stale and re-run the stages you choose. Downstream stages are added automatically. Write-once, append-only and human-authored keys are refused.',
        {
          reasoning: z
            .string()
            .min(1)
            .describe('What the answers invalidated, and why these stages and not others.'),
          stages: z
            .array(z.enum(STAGES))
            .min(1)
            .describe('The smallest set that has to run again. L1 is not available: an itinerary change is a new trip.'),
          invalidate_keys: z
            .array(z.string())
            .default([])
            .describe('Specific regenerable keys to drop. Those the chosen stages regenerate are dropped anyway.'),
        },
        async (args) => {
          toolCalls++;
          const plan = planInvalidation(store, args.stages, args.invalidate_keys ?? []);

          if (plan.stages.length === 0) {
            return errorText(
              'replan: no runnable stage in that list. L1 is not re-runnable -- a change to the itinerary itself is a new trip, not a re-plan.',
            );
          }

          const dropped = applyInvalidation(store, plan);
          const summary = await rerun(plan.stages);

          passes.push({
            reasoning: args.reasoning,
            stages: plan.stages,
            keysDropped: dropped,
            refused: plan.refused.length,
          });
          decided = true;

          const refusalText =
            plan.refused.length > 0
              ? `\n\nRefused, and they stay as they are:\n` +
                plan.refused.map((r) => `  ${r.key}: ${r.reason}`).join('\n')
              : '';

          return text(
            `Re-ran ${plan.stages.join(', ')}. ${dropped} key(s) dropped and regenerated.\n\n${summary}${refusalText}`,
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
    'Read the state summary, then call replan once with the smallest set of stages',
    'that genuinely has to run again, and say why those and not the others.',
    '',
    'If nothing they said invalidates anything, do not call replan. Say so instead.',
    'Re-running everything is always correct and always wasteful; deciding what can',
    'be reused is the whole job.',
  ].join('\n');

  const run = query({
    prompt: task,
    options: {
      model: MODEL,
      systemPrompt: loadPrompt('L6'),
      mcpServers: { l6: server },
      allowedTools: ['mcp__l6__read_state_summary', 'mcp__l6__replan'],
      settingSources: [],
      permissionMode: 'bypassPermissions',
      maxTurns: MAX_TURNS,
      maxBudgetUsd: MAX_BUDGET_USD,
    },
  });

  let costUsd = 0;
  let narrative = '';
  for await (const message of run) {
    if (message.type === 'result') {
      costUsd = message.total_cost_usd ?? 0;
      narrative = 'result' in message ? String(message.result ?? '') : '';
    }
  }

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

  return { stage: 'L6', stubbed: false, keysWritten: [], output: { passes, stopped } };
}
