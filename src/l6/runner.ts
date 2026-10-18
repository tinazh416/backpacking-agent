/**
 * The callback L6 uses to re-run stages.
 *
 * L6 decides which stages; this runs them. Kept out of the stage module so L6
 * imports no stage and cannot reach past the ones listed here, and shared by
 * both entrypoints so a re-plan means the same thing however it was started.
 *
 * ## `ran` is measured, not declared
 *
 * There is exactly one place that appends to it, and it is after the handler
 * has returned. That matters more than it looks: the whole reason this file was
 * rewritten is that a pass reported the stages it had *planned* as the stages
 * it had *run*, and nothing compared the two.
 *
 * Writing the handlers as a table rather than a run of `if` blocks is the same
 * point one level down. Three `if`s each followed by its own `ran.push` is a
 * second hand-maintained list: add a stage, forget the push, and the report is
 * wrong again in exactly the original way. `Record<ReplanStage, Handler>` makes
 * the compiler demand a handler for every stage, and the loop does the
 * accounting, so there is nothing left to keep in sync by hand.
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
 */

import { matchKey, profileKey } from '../store/keys.js';
import type { TripStore } from '../store/store.js';
import type { ProfileEntry } from '../types.js';
import { renderPlan } from '../l5/render.js';
import { runL3 } from '../stages/l3.js';
import { runL4 } from '../stages/l4.js';
import type { L4Output } from '../stages/l4.js';
import { STAGES, downstreamOf } from './invalidate.js';
import type { ReplanStage } from './invalidate.js';
import type { ReplanResult, StageRunner } from '../stages/l6.js';
import type { StageLimits } from '../stages/limits.js';

/** Carried between handlers: L4 needs the profile L3 may just have rewritten. */
interface Pass {
  store: TripStore;
  tripId: string;
  profile: ProfileEntry[];
  limits?: StageLimits;
  /** Set by L5's handler, returned to the caller. */
  plan?: string;
}

/**
 * What one stage does in a re-plan.
 *
 * Returning a string means it ran, and the string is what the model is told.
 * Returning null means there was nothing for it to do — a real outcome, not a
 * failure, and not something to count as having run.
 */
type Handler = (pass: Pass) => Promise<string | null>;

/**
 * One entry per replannable stage. `Record<ReplanStage, Handler>` rather than a
 * partial map on purpose: adding a stage to `STAGES` is a compile error until
 * it is handled here, which is the drift this table exists to stop.
 *
 * L2 is absent because `ReplanStage` excludes it. Research is append-only, so
 * re-running it writes findings under a new `as_of` — a refresh, which is
 * `npm run resume` and a deliberate act.
 */
const HANDLERS: Record<ReplanStage, Handler> = {
  L3: async (pass) => {
    pass.profile = (await runL3(pass.store, pass.tripId, pass.limits)).output;
    return `L3: ${pass.profile.length} entries`;
  },

  L4: async (pass) => {
    const again = await runL4(pass.store, pass.tripId, pass.profile);
    const w = again.output.weight;
    return (
      `L4: run ${again.output.dry_run.days}d across ${again.output.dry_run.legs.length} leg(s), ` +
      `${again.output.requirements.length} requirements, ${again.output.gaps.length} gaps, ` +
      `projected ${w.projected_grams}g against ${w.capacity_grams}g`
    );
  },

  L5: async (pass) => {
    const match = pass.store.get<L4Output>(matchKey(pass.tripId));
    if (!match) {
      // Nothing to recompose is not a failure and is not a run.
      return null;
    }
    pass.plan = renderPlan(pass.store, pass.tripId, pass.profile, match);
    return (
      `L5: plan recomposed from current state (${match.gaps.length} gaps). ` +
      'The conversation is not replayed -- you were called with its answers, so an answer ' +
      'given inside this pass could not reach you.'
    );
  },
};

/** Why a named stage produced nothing. Specific to the stage, because the model acts on it. */
const NOTHING_TO_DO: Record<ReplanStage, string> = {
  L3: 'no research in state to synthesise from.',
  L4: 'no profile to join against.',
  L5: 'no MATCH in state, so L4 has not produced a plan to recompose.',
};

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
    const pass: Pass = {
      store,
      tripId,
      profile: store.get<ProfileEntry[]>(profileKey(tripId)) ?? fallbackProfile,
      ...(limits ? { limits } : {}),
    };

    const done: string[] = [];
    const ran: ReplanStage[] = [];
    /** Stages skipped because something they depend on did not run. */
    const blocked = new Set<ReplanStage>();

    // STAGES is in dependency order, so iterating it is the order to run in.
    // The `if` blocks this replaced encoded that order by where they sat.
    for (const stage of STAGES) {
      if (!stages.includes(stage)) continue;

      if (blocked.has(stage)) {
        done.push(
          `NOT re-run -- ${stage}: something it depends on did not run, and running it against ` +
            'stale inputs would mix numbers from one profile with a profile from another.',
        );
        continue;
      }

      try {
        const note = await HANDLERS[stage](pass);
        if (note === null) {
          done.push(`NOT re-run -- ${stage}: ${NOTHING_TO_DO[stage]}`);
          for (const d of downstreamOf(stage)) blocked.add(d);
          continue;
        }
        // The only place `ran` grows, and it is after the work.
        ran.push(stage);
        done.push(note);
      } catch (err) {
        // A stage that throws must not take the pass down with it. The keys it
        // was going to regenerate were already dropped before this runner was
        // called, so the model needs to be told what is now missing — silence
        // here means it believes a plan exists that does not.
        const message = err instanceof Error ? err.message : String(err);
        done.push(
          `FAILED -- ${stage}: ${message}\n` +
            `  The keys ${stage} regenerates were invalidated before it ran, so trip state is ` +
            'now missing them. Say so rather than presenting the plan as current.',
        );
        for (const d of downstreamOf(stage)) blocked.add(d);
      }
    }

    store.flush();
    return {
      summary: done.length > 0 ? done.join('\n') : 'nothing downstream to recompute',
      ran,
      ...(pass.plan === undefined ? {} : { plan: pass.plan }),
    };
  };
}
