/**
 * The callback L6 uses to re-run stages.
 *
 * L6 decides which stages; this runs them. Kept out of the stage module so L6
 * imports no stage and cannot reach past the ones listed here, and shared by
 * both entrypoints so a re-plan means the same thing however it was started.
 *
 * ## What "re-running L5" means
 *
 * Not holding the conversation again. L6 is invoked *with* L5's answers, so an
 * L5 re-entered from inside the loop would produce answers the current pass has
 * no way to receive — the traveller would say something and nothing would
 * happen, which is the inert-decision failure the `resolves` rules exist to
 * prevent. The question budget would also reset on every pass.
 *
 * What L5 owns that a re-plan genuinely invalidates is the **plan the traveller
 * is looking at**. That is `renderPlan`, it is deterministic, and it costs
 * nothing. So L5 in a re-plan means "recompose the plan from the state that now
 * exists", and the recomposed text is handed back so the caller can show that
 * rather than the one composed before the correction.
 *
 * This is why L5 stays in `EFFECT_STAGES`: a correction really does reach it.
 * It reaches the presentation, not the conversation.
 */

import { matchKey, profileKey } from '../store/keys.js';
import type { TripStore } from '../store/store.js';
import type { ProfileEntry } from '../types.js';
import { renderPlan } from '../l5/render.js';
import { runL3 } from '../stages/l3.js';
import { runL4 } from '../stages/l4.js';
import type { L4Output } from '../stages/l4.js';
import type { ReplanStage } from './invalidate.js';
import type { ReplanResult, StageRunner } from '../stages/l6.js';
import type { StageLimits } from '../stages/limits.js';

/**
 * The message a stage gets when it was named and did not run.
 *
 * There used to be one message for every case, explaining that research is
 * append-only and that re-running it is `npm run resume`. That is a true thing
 * to say about L2 — and **L2 cannot appear here**: `ReplanStage` is L3, L4 and
 * L5, so the only member that could ever reach it was L5, which the runner ran
 * neither then nor now. The explanation was therefore attached exclusively to
 * the one stage it was false about, and it is an instruction the model reads
 * and acts on.
 *
 * L3 and L4 always run when named, so the only honest entry here is L5's, and
 * it only applies when there is no plan to recompose.
 */
const UNKNOWN_REASON =
  'Not a stage this runner re-runs. The replannable set is L3, L4 and L5, and L5 means recomposing the plan rather than repeating the conversation.';

export function makeReplanRunner(
  store: TripStore,
  tripId: string,
  fallbackProfile: ProfileEntry[],
  /**
   * Passed through to the stages L6 re-runs. Without it a re-plan is the one
   * place the run's envelope does not reach: three passes of L3 is $18 of
   * ceiling on top of a pipeline that has already spent.
   */
  limits?: StageLimits,
): StageRunner {
  return async (stages: ReplanStage[]): Promise<ReplanResult> => {
    const done: string[] = [];
    // What actually executed, as against what was asked for. These were the
    // same value once, reported as "re-ran", and they were not the same thing:
    // a pass that planned L4 and L5 and ran only L4 said it had run both.
    const ran: ReplanStage[] = [];
    let profile = store.get<ProfileEntry[]>(profileKey(tripId)) ?? fallbackProfile;

    // L2 is deliberately not re-invoked. Research is append-only, so re-running
    // it means adding records under a new as_of -- a refresh, which is what
    // scripts/resume.ts exists for, not something a re-plan does silently.
    if (stages.includes('L3')) {
      profile = (await runL3(store, tripId, limits)).output;
      ran.push('L3');
      done.push(`L3: ${profile.length} entries`);
    }
    if (stages.includes('L4')) {
      const again = await runL4(store, tripId, profile);
      const w = again.output.weight;
      ran.push('L4');
      done.push(
        `L4: run ${again.output.dry_run.days}d across ${again.output.dry_run.legs.length} leg(s), ` +
          `${again.output.requirements.length} requirements, ${again.output.gaps.length} gaps, ` +
          `projected ${w.projected_grams}g against ${w.capacity_grams}g`,
      );
    }

    // L5: recompose, do not re-converse. See the note at the top.
    let plan: string | undefined;
    if (stages.includes('L5')) {
      const match = store.get<L4Output>(matchKey(tripId));
      if (match) {
        plan = renderPlan(store, tripId, profile, match);
        ran.push('L5');
        done.push(
          `L5: plan recomposed from current state (${match.gaps.length} gaps). ` +
            'The conversation is not replayed -- you were called with its answers, so an answer ' +
            'given inside this pass could not reach you.',
        );
      } else {
        done.push('L5: nothing to recompose -- no MATCH in state, so L4 has not produced a plan.');
      }
    }

    // Say what was NOT run, and say it about the stage in question. Reporting
    // plain success is how the model once came to believe a Chamonix laundry
    // finding had been appended when none had.
    for (const stage of stages.filter((s) => !ran.includes(s))) {
      done.push(`NOT re-run -- ${stage}: ${UNKNOWN_REASON}`);
    }

    store.flush();
    return {
      summary: done.length > 0 ? done.join('\n') : 'nothing downstream to recompute',
      ran,
      ...(plan === undefined ? {} : { plan }),
    };
  };
}
