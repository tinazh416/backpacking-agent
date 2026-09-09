/**
 * Entry point. npm run interactive fixtures/trip-learn-french-and-ski.txt
 *
 * Not interactive yet -- L5 is a stub and asks nothing. The name is the one
 * SETUP.md specifies, and the real L5 conversation lands here.
 */

import { existsSync, readFileSync } from 'node:fs';
import { basename } from 'node:path';
import { runPipeline } from '../src/orchestrator.js';
import { deferAllAsker, terminalAsker } from '../src/asker.js';

async function main(): Promise<void> {
  const fixture = process.argv[2] ?? 'fixtures/trip-learn-french-and-ski.txt';

  if (!existsSync(fixture)) {
    console.error(`No such fixture: ${fixture}`);
    console.error('Usage: npm run interactive <path-to-trip-text>');
    process.exitCode = 1;
    return;
  }

  const tripText = readFileSync(fixture, 'utf8');
  console.log(`fixture: ${fixture} (${tripText.length} chars)`);

  // PACKING_ANSWERS is a JSON object of question_id -> answer. It exists so a
  // run can be reproduced without a terminal; anything not listed is still
  // asked, or deferred when there is no TTY to ask on.
  let scripted: Record<string, string> | undefined;
  if (process.env.PACKING_ANSWERS) {
    try {
      scripted = JSON.parse(process.env.PACKING_ANSWERS);
      console.log(`scripted answers for: ${Object.keys(scripted!).join(', ')}`);
    } catch {
      console.error('PACKING_ANSWERS is not valid JSON. Expected {"question-id": "answer"}.');
      process.exitCode = 1;
      return;
    }
  }

  // PACKING_ANSWER_ALL answers every unscripted question with one canned string.
  // A test affordance: L1 and L5 invent their own question_ids, so there is no
  // way to script them ahead of time. Same flag resume.ts takes.
  const answerAll = process.env.PACKING_ANSWER_ALL;
  if (answerAll) console.log('PACKING_ANSWER_ALL is set: every unscripted question gets a canned answer.');

  // Without a TTY and without answers, every question defers and L1 stops rather
  // than guessing at bag capacity. That is intended, not a limit.
  const interactive = process.stdin.isTTY === true;
  if (!interactive && !scripted && !answerAll) {
    console.log('stdin is not a TTY: questions defer, and L1 will stop rather than assume.');
  }

  const outcome = await runPipeline({
    tripText,
    tripId: basename(fixture).replace(/\.txt$/, ''),
    asker:
      interactive || scripted || answerAll
        ? terminalAsker({ scripted, ...(answerAll ? { answerAll } : {}) })
        : deferAllAsker,
  });

  console.log(outcome.report);
  console.log(`\nstate: ${outcome.stateFile}  (${outcome.keysWritten} keys written)`);
  console.log('Read the state file, not this output. Does the JSON show reasoning, or only answers?');
}

main().catch((err) => {
  console.error(`\nrun failed: ${err instanceof Error ? err.message : String(err)}`);
  process.exitCode = 1;
});
