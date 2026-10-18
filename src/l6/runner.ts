/**
 * The callback L6 uses to re-run stages.
 *
 * L6 decides which stages; this runs them. Kept out of the stage module so L6
 * imports no stage and cannot reach past the ones listed here, and shared by
 * both entrypoints so a re-plan means the same thing however it was started.
 */

import { profileKey } from '../store/keys.js';
import type { TripStore } from '../store/store.js';
import type { ProfileEntry } from '../types.js';
import { runL3 } from '../stages/l3.js';
import { runL4 } from '../stages/l4.js';
import type { ReplanStage } from './invalidate.js';
import type { StageRunner } from '../stages/l6.js';
import type { StageLimits } from '../stages/limits.js';

export function makeReplanRunner(
  store: TripStore,
  tripId: string,
  fallbackProfile: ProfileEntry[],
  /**
   * Passed through to the stages L6 re-runs. Without it a re-plan is the one
   * place the run's envelope does not reach: three passes of L3 and L5 is $30
   * of ceiling on top of a pipeline that has already spent, which is most of
   * the reason a per-stage ceiling is not a per-run one.
   */
  limits?: StageLimits,
): StageRunner {
  return async (stages: ReplanStage[]) => {
    const done: string[] = [];
    let profile = store.get<ProfileEntry[]>(profileKey(tripId)) ?? fallbackProfile;

    // L2 is deliberately not re-invoked. Research is append-only, so re-running
    // it means adding records under a new as_of -- a refresh, which is what
    // scripts/resume.ts exists for, not something a re-plan does silently.
    if (stages.includes('L3')) {
      profile = (await runL3(store, tripId, limits)).output;
      done.push(`L3: ${profile.length} entries`);
    }
    if (stages.includes('L4')) {
      const again = await runL4(store, tripId, profile);
      const w = again.output.weight;
      done.push(
        `L4: run ${again.output.dry_run.days}d across ${again.output.dry_run.legs.length} leg(s), ` +
          `${again.output.requirements.length} requirements, ${again.output.gaps.length} gaps, ` +
          `projected ${w.projected_grams}g against ${w.capacity_grams}g`,
      );
    }
    // Say what was NOT run. L6 asked for L2.1 on its first real pass, this
    // runner does not re-research, and reporting plain success meant the model
    // believed a Chamonix laundry finding had been appended when none had.
    const notRun = stages.filter((s) => s !== 'L3' && s !== 'L4');
    if (notRun.length > 0) {
      done.push(
        `NOT re-run: ${notRun.join(', ')}. Research is append-only, so re-running it is a refresh ` +
          'under a new as_of -- that is "npm run resume", not something a re-plan does silently. ' +
          'If a fact the traveller gave you should change the arithmetic, record it as a decision ' +
          'with a resolves block: L4 reads those, and they outrank research.',
      );
    }

    store.flush();
    return done.length > 0 ? done.join('\n') : 'nothing downstream to recompute';
  };
}
