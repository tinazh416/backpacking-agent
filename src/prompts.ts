/**
 * System prompts live in src/prompts/*.md and load at runtime. Edit the
 * markdown, not a string literal in a stage module.
 *
 * Loading is eager and throws on a missing file, so a renamed prompt fails at
 * startup rather than three stages into a run.
 */

import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const PROMPT_DIR = join(dirname(fileURLToPath(import.meta.url)), 'prompts');

export const PROMPT_FILES = {
  'L1': 'l1-extract.md',
  'L2.0': 'l2-attire.md',
  'L2.1': 'l2-logistics.md',
  'L3': 'l3-profile.md',
  'L5': 'l5-iterate.md',
  'L6': 'l6-replan.md',
} as const;

export type PromptId = keyof typeof PROMPT_FILES;

export function loadPrompt(id: PromptId): string {
  const file = join(PROMPT_DIR, PROMPT_FILES[id]);
  try {
    return readFileSync(file, 'utf8');
  } catch {
    throw new Error(`prompt for ${id} not found at ${file}`);
  }
}

/** Called at startup so a missing or renamed prompt is a startup failure. */
export function loadAllPrompts(): Record<PromptId, string> {
  const out = {} as Record<PromptId, string>;
  for (const id of Object.keys(PROMPT_FILES) as PromptId[]) out[id] = loadPrompt(id);
  return out;
}
