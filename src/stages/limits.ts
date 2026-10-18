/**
 * What a caller may impose on a stage: a way to stop it, and a ceiling on what
 * it may still spend.
 *
 * Both exist for the same reason — a run that somebody else started, on money
 * that is not theirs. A stage decides how to do its work; it does not decide
 * whether it is still allowed to.
 *
 * It is an argument rather than ambient state on purpose. A budget read from a
 * module variable or an async context would be a second source of truth for a
 * spend boundary, which is the thing `src/tools/registry.ts` was deleted for.
 * If a stage can spend, its caller hands it the limit explicitly.
 */

/** The reason attached to an abort the caller asked for, so a stage can name it. */
export class StageAborted extends Error {
  constructor(
    readonly label: string,
    reason: string,
  ) {
    super(`${label}: the run was stopped — ${reason}`);
    this.name = 'StageAborted';
  }
}

export interface StageLimits {
  /**
   * Aborts the stage's `query()`. Parking a run that nobody is answering,
   * abandoning one past its wall-clock cap, and shutting the server down are
   * all the same thing from in here: stop, now, and let what is on disk stand.
   */
  signal?: AbortSignal;
  /**
   * Dollars this run may still spend, read when a stage is about to start a
   * call rather than passed as a number, because L6 re-runs stages and the
   * figure moves underneath it.
   *
   * A stage takes the lower of this and its own ceiling. Its own ceiling is
   * what keeps one prompt from becoming an unbounded run; this is what keeps
   * one run from becoming an unbounded month.
   */
  remainingUsd?: () => number;
  /**
   * Called when the run's envelope, not the stage's own ceiling, is what caps
   * this stage.
   *
   * It is the difference between a stage that finished and a stage that ran out
   * of money, and from the outside those look identical: both return a profile,
   * a plan, a set of findings. A plan truncated by the budget must say so
   * loudly rather than reading as complete, and this is the only moment anyone
   * can tell.
   */
  onBudgetBound?: (info: { stage: string; ceilingUsd: number; remainingUsd: number }) => void;
}

/**
 * The budget to hand `query()`: the stage's own ceiling, or what is left of the
 * run, whichever is smaller.
 *
 * Never below zero. A negative `maxBudgetUsd` is not a refusal the SDK
 * understands, and the caller is responsible for not starting a stage it cannot
 * pay for — this only stops one that is already running from going further.
 */
export function budgetFor(stageCeilingUsd: number, limits?: StageLimits, stage = 'stage'): number {
  const remaining = limits?.remainingUsd?.();
  if (remaining === undefined) return stageCeilingUsd;
  if (remaining < stageCeilingUsd) {
    limits?.onBudgetBound?.({ stage, ceilingUsd: stageCeilingUsd, remainingUsd: remaining });
  }
  return Math.max(0, Math.min(stageCeilingUsd, remaining));
}

/** Whether the caller has already stopped the run, checked before paying for anything. */
export function abortedReason(limits: StageLimits | undefined): string | undefined {
  if (!limits?.signal?.aborted) return undefined;
  const reason = limits.signal.reason as unknown;
  if (reason instanceof Error) return reason.message;
  return typeof reason === 'string' && reason.length > 0 ? reason : 'the caller aborted it';
}

/**
 * The error a stage throws when the caller stopped it.
 *
 * Stages already translate their own abort — the SDK throws "Operation aborted"
 * from inside the stream loop, which says nothing about why. A caller's abort
 * needs the same treatment for the same reason: the run's status depends on
 * telling "parked" apart from "failed", and `Operation aborted` cannot.
 */
export function stoppedBy(limits: StageLimits | undefined, label: string): Error {
  const reason = abortedReason(limits);
  if (reason === undefined) return new StageAborted(label, 'aborted');
  // Already one of ours, carrying the reason the caller set. Pass it through so
  // the run records why rather than that it stopped.
  const given = limits?.signal?.reason;
  return given instanceof StageAborted ? given : new StageAborted(label, reason);
}
