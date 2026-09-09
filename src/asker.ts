/**
 * Putting a question to the person at the terminal.
 *
 * Interaction design, spec section 17: lead with the finding, then the
 * question, then what the answer changes. Offer options but keep free text
 * open. Allow deferral. One at a time, never batched -- that part is enforced
 * by the tool taking a single question.
 *
 * Plain ASCII. No emoji or box drawing; they break on Windows terminals.
 */

import { createInterface } from 'node:readline/promises';
import { stdin, stdout } from 'node:process';
import type { Asker } from './tools/handlers.js';

export interface AskerOptions {
  /** Questions the caller has already answered, keyed by question_id. Used for scripted runs. */
  scripted?: Record<string, string>;
  /**
   * Answer every unscripted question with this text. A test affordance and
   * nothing else: L5 chooses its own question_ids, so there is no way to script
   * them in advance and therefore no way to exercise the re-plan loop without
   * it. The answer says plainly that it is scripted, so it cannot be mistaken
   * for something the traveller said.
   */
  answerAll?: string;
}

/** Reads from the terminal. Returns null when the person defers. */
export function terminalAsker(options: AskerOptions = {}): Asker {
  const scripted = options.scripted ?? {};

  return async (q) => {
    if (q.question_id in scripted) {
      const answer = scripted[q.question_id]!;
      stdout.write(`\n  ${q.question}\n  (scripted) ${answer}\n`);
      return answer;
    }

    if (options.answerAll !== undefined) {
      stdout.write(`\n  ${q.question}\n  (scripted answer-all) ${options.answerAll}\n`);
      return options.answerAll;
    }

    // No terminal to ask on. Defer rather than block on a readline that will
    // never be answered -- a scripted run supplies the questions it knows about
    // and must not hang on the ones it does not.
    if (stdin.isTTY !== true) {
      stdout.write(`\n  ${q.question}\n  (no terminal) deferred\n`);
      return null;
    }

    const lines = ['', `  ${q.finding}`, '', `  ${q.question}`];
    if (q.options && q.options.length > 0) {
      lines.push('', ...q.options.map((o, i) => `    ${i + 1}. ${o}`));
    }
    lines.push('', `  This changes: ${q.what_it_changes}`);
    lines.push(q.deferrable ? '  Enter to defer.' : '  An answer is needed to continue.');
    lines.push('');
    stdout.write(lines.join('\n'));

    const rl = createInterface({ input: stdin, output: stdout });
    try {
      for (;;) {
        const raw = (await rl.question('  > ')).trim();
        if (raw.length > 0) {
          // A bare number picks one of the offered options; anything else is free text.
          const pick = Number(raw);
          if (q.options && Number.isInteger(pick) && pick >= 1 && pick <= q.options.length) {
            return q.options[pick - 1]!;
          }
          return raw;
        }
        if (q.deferrable) return null;
        stdout.write('  Not deferrable -- this one has to be answered.\n');
      }
    } finally {
      rl.close();
    }
  };
}

/**
 * For non-interactive runs. Every question is deferred, which means anything
 * that requires an answer fails loudly rather than being quietly defaulted.
 */
export const deferAllAsker: Asker = async (q) => {
  stdout.write(`  [non-interactive] deferring ${q.question_id}: ${q.question}\n`);
  return null;
};
