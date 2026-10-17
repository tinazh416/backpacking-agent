/**
 * A liveness guard for `query()`.
 *
 * ## The failure this exists for
 *
 * A full-pipeline run died mid-L2 and exited **0**, with no error, no output
 * past the fan-out banner, and nothing written. Exit 0 ruled out a memory kill
 * (137) and ruled out `main().catch()`, which sets exit 1. Nothing in this
 * repo or the SDK calls `process.exit`.
 *
 * What is left is the only thing consistent with all three: a promise that
 * never settles. **A pending promise does not keep the Node event loop
 * alive** — only handles do. When a `query()` subprocess goes away without the
 * SDK settling its async iterator, the `for await` hangs on a promise nobody
 * will resolve, the last handle closes, and Node drains and exits 0 with the
 * whole pipeline still notionally in progress.
 *
 * Nothing in our code dropped that promise: the pool awaits `Promise.all` over
 * its workers, each worker awaits its task, each task awaits the stream. The
 * gap was that we awaited it *forever*.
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
 * Set from measurement, not taste: the slowest inter-message gap ever recorded
 * here is 72.3s per turn, on L3's single whole-trip call. 300s is 4.1x that,
 * so it cannot fire on a call that is merely slow. It is not meant to be a
 * tight bound — the thing it catches produces no messages ever again, so any
 * finite value catches it, and the only risk worth managing is firing early.
 */
export const IDLE_TIMEOUT_MS = 300_000;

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
}

export function watchdog(label: string, idleMs: number = IDLE_TIMEOUT_MS): Watchdog {
  let timer: NodeJS.Timeout | undefined;
  let paused = 0;
  let stopped = false;
  let wedged: StageWedged | undefined;
  const controller = new AbortController();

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

  return {
    controller,
    tick: arm,
    pause() {
      paused += 1;
      disarm();
      let resumed = false;
      return () => {
        if (resumed) return;
        resumed = true;
        paused -= 1;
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
  };
}
