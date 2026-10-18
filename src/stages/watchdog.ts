/**
 * A liveness guard for `query()`.
 *
 * ## The failure this exists for
 *
 * A full-pipeline run died mid-L2 with no error, no output past the fan-out
 * banner, and nothing written.
 *
 * **The cause was never established.** The first diagnosis leaned on the run
 * reporting exit 0, which supposedly ruled out a memory kill. That reading was
 * wrong: the command was piped to `tail`, and a pipeline exits with the status
 * of its *last* command, so the 0 was tail's and said nothing about npm. A
 * SIGKILL would look identical from outside, and buffered output would be lost
 * either way. What remains true is narrower: nothing here or in the SDK calls
 * `process.exit`, and nothing in our code drops a promise — the pool awaits
 * `Promise.all` over its workers, each worker awaits its task, each task
 * awaits the stream.
 *
 * One candidate is still worth guarding: **a pending promise does not keep the
 * Node event loop alive** — only handles do. If a `query()` subprocess goes
 * away without the SDK settling its async iterator, the `for await` waits on a
 * promise nobody will resolve, and the process can drain and exit mid-run.
 *
 * This guard does not depend on which of those happened. Both a wedged
 * subprocess and a hung iterator look the same from here — silence — and both
 * become a recorded, retryable failure instead of a run that evaporates.
 *
 * ## Why idle rather than a deadline
 *
 * A wall-clock deadline would be wrong on L1 and L5. Their `ask_user` handler
 * does `await askUser(...)`, which on a terminal blocks until a person types.
 * A deadline there aborts the traveller for thinking too long.
 *
 * So the guard measures **silence**, not elapsed time, and the ask_user
 * handlers suspend it while they wait on a human. A wedged subprocess is
 * silent; a person thinking is silent too, but we know when that is happening
 * because we are the ones waiting.
 */

import { StageAborted } from './limits.js';

/** The reason attached to an abort, so a stage can tell it from any other failure. */
export class StageWedged extends Error {
  constructor(label: string, idleMs: number) {
    super(
      `${label}: no activity from the subprocess for ${Math.round(idleMs / 1000)}s. ` +
        `Treating it as wedged and aborting, because an unsettled query() hangs the ` +
        `stage and lets the process exit 0 with nothing recorded.`,
    );
    this.name = 'StageWedged';
  }
}

/**
 * Silence we allow before calling a subprocess dead.
 *
 * 300s was derived from 72.3s/turn on L3's single whole-trip call, read as
 * "4.1x the slowest gap ever measured". That was a mean dressed up as a
 * maximum, and L3 aborted at 416s on the first run that used it.
 *
 * The distribution is not flat. L3 ends by generating one `write_profile`
 * payload of 700-900 entries, which is a single message that takes as long as
 * it takes; the turns before it are quick. A mean per turn says nothing about
 * that one gap.
 *
 * So: per stage, generous, and the real number comes from `maxGapMs`, which is
 * recorded on every successful run. Tighten these from that, not from an
 * average.
 */
export const IDLE_TIMEOUT_MS = 300_000;

/**
 * L3 writes the whole profile in one tool call. On the France fixture that is
 * ~709 entries in a single generation, and 300s fired inside it.
 *
 * Now measured rather than guessed: the next completed L3 recorded a longest
 * gap of **469s** over a 598s stage — so that one message accounts for 78% of
 * the stage, and the 300s derived from a 72.3s mean was 1.56x too small. 900s
 * is 1.9x the measured maximum.
 *
 * Every other stage streams a message per turn and has no equivalent silence:
 * L5 measured 20s against the same 300s on that run.
 */
export const L3_IDLE_TIMEOUT_MS = 900_000;

export interface Watchdog {
  /** Pass to `query({ options: { abortController } })`. */
  readonly controller: AbortController;
  /** Call on every stream message. Resets the silence. */
  tick(): void;
  /**
   * Suspend while awaiting something that is legitimately slow and not the
   * subprocess — a person answering a question. Returns the resume function;
   * call it in a `finally`.
   */
  pause(): () => void;
  /** Stop the timer. Always call in a `finally`, or the timer holds the loop open. */
  stop(): void;
  /** Set when the guard fired, so the stage can throw rather than return empty. */
  readonly wedged: StageWedged | undefined;
  /**
   * The longest silence actually observed, excluding time spent paused.
   *
   * Without it the threshold is a guess nobody revisits: 300s either never
   * fires because it is generous or fires because it is tight, and only this
   * number says which. Time waiting on a person is not counted -- that is not
   * the subprocess being quiet.
   */
  readonly maxGapMs: number;
}

export function watchdog(
  label: string,
  idleMs: number = IDLE_TIMEOUT_MS,
  /**
   * The caller's own reason to stop: a run being parked, abandoned past its
   * wall-clock cap, or a server shutting down. Routed through the same
   * controller as the guard because `query()` takes one controller, and because
   * every stage's abort handling is already written around it — a second
   * mechanism would be a second thing to get right in five places.
   */
  external?: AbortSignal,
): Watchdog {
  let timer: NodeJS.Timeout | undefined;
  let paused = 0;
  let stopped = false;
  let wedged: StageWedged | undefined;
  let lastTick = Date.now();
  let maxGapMs = 0;
  const controller = new AbortController();

  if (external) {
    const relay = () => controller.abort(external.reason ?? new StageAborted(label, 'aborted'));
    if (external.aborted) relay();
    // `once` so a finished stage's controller is not held alive by a signal the
    // next stage still uses.
    else external.addEventListener('abort', relay, { once: true });
  }

  const arm = () => {
    if (stopped || paused > 0) return;
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => {
      wedged = new StageWedged(label, idleMs);
      controller.abort(wedged);
    }, idleMs);
    // Do not let the guard itself be the handle that keeps the process alive.
    // If every other handle has gone, the run is over and this timer firing
    // into an empty process helps nobody.
    timer.unref?.();
  };

  const disarm = () => {
    if (timer) clearTimeout(timer);
    timer = undefined;
  };

  arm();

  const tick = () => {
    const now = Date.now();
    if (paused === 0) {
      const gap = now - lastTick;
      if (gap > maxGapMs) maxGapMs = gap;
    }
    lastTick = now;
    arm();
  };

  return {
    controller,
    tick,
    pause() {
      paused += 1;
      disarm();
      let resumed = false;
      return () => {
        if (resumed) return;
        resumed = true;
        paused -= 1;
        // The clock restarts from the answer. A person taking a minute is not
        // a gap in the subprocess, and counting it would make the measured
        // maximum a measure of how slowly someone types.
        lastTick = Date.now();
        arm();
      };
    },
    stop() {
      stopped = true;
      disarm();
    },
    get wedged() {
      return wedged;
    },
    get maxGapMs() {
      return maxGapMs;
    },
  };
}
