/**
 * Spawn control for the research fan-out.
 *
 * Three ceilings, all set before anything runs and all logged, because without
 * them one prompt becomes a tree: twelve web-research calls, each free to
 * search as long as it likes, each able to spawn more.
 *
 *   depth       - 0. These are parallel query() calls, not subagents. The Task
 *                 tool is simply absent from the lane, so there is nothing to
 *                 spawn with. L5 is the only stage that may spawn at all.
 *   concurrency - how many calls are in flight at once. Not the same as the
 *                 number of calls: all twelve are issued, at most N run.
 *   budget      - a per-call ceiling the SDK enforces, and a running total this
 *                 module enforces by refusing to start new work past it.
 */

export interface PoolLimits {
  concurrency: number;
  /** Hard stop for the whole fan-out, in USD. */
  totalBudgetUsd: number;
  /** Passed to each query() as maxBudgetUsd. */
  perCallBudgetUsd: number;
  /** Always 0 here. Recorded so the value is stated rather than implied. */
  spawnDepth: 0;
}

export interface PoolOutcome<T> {
  results: (T | undefined)[];
  spentUsd: number;
  /** Tasks never started because the total budget ran out. */
  skipped: number;
}

/**
 * Run tasks with at most `concurrency` in flight, stopping cleanly if the
 * running total passes the ceiling.
 *
 * A task that throws does not stop the rest: partial failure means proceed with
 * what returned and log what did not. Its slot in `results` stays undefined.
 */
export async function runPool<T>(
  tasks: ((budgetLeft: number) => Promise<{ value: T; costUsd: number }>)[],
  limits: PoolLimits,
  onError: (index: number, error: unknown) => void,
): Promise<PoolOutcome<T>> {
  const results: (T | undefined)[] = new Array(tasks.length).fill(undefined);
  let spentUsd = 0;
  let skipped = 0;
  let next = 0;

  const worker = async (): Promise<void> => {
    for (;;) {
      const index = next++;
      if (index >= tasks.length) return;

      const budgetLeft = limits.totalBudgetUsd - spentUsd;
      if (budgetLeft <= 0) {
        skipped++;
        continue;
      }

      try {
        const { value, costUsd } = await tasks[index]!(budgetLeft);
        results[index] = value;
        spentUsd += costUsd;
      } catch (error) {
        onError(index, error);
      }
    }
  };

  await Promise.all(
    Array.from({ length: Math.max(1, Math.min(limits.concurrency, tasks.length)) }, worker),
  );

  return { results, spentUsd, skipped };
}

export function describeLimits(limits: PoolLimits, taskCount: number): string {
  return (
    `  spawn depth ${limits.spawnDepth} (no Task tool in the lane), ` +
    `concurrency ${limits.concurrency} of ${taskCount} calls, ` +
    `budget $${limits.perCallBudgetUsd.toFixed(2)}/call, $${limits.totalBudgetUsd.toFixed(2)} total`
  );
}
