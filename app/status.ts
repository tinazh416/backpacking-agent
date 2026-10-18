import type { TripView } from '../src/web/jobs.js';

/**
 * What the page says about a run, in one place so it can be read as a set.
 *
 * It is here rather than inline in the component because the states have to be
 * checked against each other, not one at a time. A parked run was once
 * described as "The server stopped while this run was in progress" — a sentence
 * that was false, confident, and sent two people looking for a crash that never
 * happened. That was possible because the parked branch and the interrupted
 * branch were written in different places and nobody ever read them together.
 *
 * The rule each line is held to: **true of this state and of no other.** A line
 * that would also be true of a neighbouring state is not specific enough to be
 * worth showing, because the reader will act on the difference.
 */

export const STATUS_LABEL: Record<TripView['status'], string> = {
  queued: 'waiting its turn',
  running: 'running',
  awaiting_answer: 'waiting for your answer',
  // Not a failure. It gave up the run slot and kept everything else.
  parked: 'paused',
  // Over, and nothing went wrong: it ran out of time.
  abandoned: 'stopped — out of time',
  done: 'finished',
  failed: 'failed',
  // State says a run is in progress and nothing in this server is behind it.
  interrupted: 'not running',
  none: 'not run from here',
};

export type Tone = 'notice' | 'error';

export interface StatusMessage {
  tone: Tone;
  text: string;
  /** Shown only to whoever runs the server, never to a visitor. */
  operatorHint?: string;
}

/**
 * The default sentence for a state, used when nothing wrote a better one.
 *
 * Whoever ended a run knows why it ended and writes that on the record, so a
 * `note` always wins: "nobody answered for ten minutes" beats "paused". These
 * are the fallbacks, and each still has to be true on its own.
 */
const DEFAULT_TEXT: Partial<Record<TripView['status'], StatusMessage>> = {
  queued: {
    tone: 'notice',
    text: 'Waiting its turn. One run happens at a time, so this starts when the one ahead of it finishes.',
  },
  running: {
    tone: 'notice',
    text: 'Running. It researches every leg of the trip, which takes several minutes.',
  },
  awaiting_answer: {
    tone: 'notice',
    text: 'Waiting for your answer to the question below.',
  },
  parked: {
    tone: 'notice',
    text: 'Paused: it gave up its turn so other runs could go. Answering below starts it again from where it stopped — nothing is lost.',
  },
  abandoned: {
    tone: 'error',
    text: 'Stopped: this run passed its time limit. Nothing went wrong, and whatever it worked out before stopping is below.',
  },
  failed: {
    tone: 'error',
    text: 'Something went wrong and the run stopped.',
  },
  interrupted: {
    tone: 'error',
    // Deliberately narrower than the old wording. This state means only that
    // trip state claims a run is in progress and nothing in this server is
    // behind it. A stopped server is one cause; it is not the only one, and
    // asserting it was is what made the old line a lie.
    text: 'Nothing is working on this at the moment. What had been written is below.',
  },
};

/**
 * What to show above a run, or null when the state speaks for itself.
 *
 * `done` and `none` get nothing: a finished plan is its own message, and a trip
 * that was never run from here has no run to describe.
 */
export function statusMessage(trip: TripView): StatusMessage | null {
  const base = DEFAULT_TEXT[trip.status];
  if (!base) return null;

  const note = trip.run?.note;
  const message: StatusMessage = note ? { tone: base.tone, text: note } : base;

  // `npm run resume` is an instruction for whoever owns the machine. On a
  // deployment other people submit to it is noise at best, and at worst it
  // tells a visitor to run a command they cannot run.
  if (trip.status === 'interrupted' && !trip.invite_mode && trip.legs.length > 0) {
    return {
      ...message,
      operatorHint: `The itinerary and any research are saved; \`npm run resume ${trip.trip_id}\` picks up from them.`,
    };
  }
  return message;
}

/** Whether the pending question should be offered. Parked runs still ask. */
export function acceptsAnswer(trip: TripView): boolean {
  return trip.status === 'awaiting_answer' || trip.status === 'parked';
}
