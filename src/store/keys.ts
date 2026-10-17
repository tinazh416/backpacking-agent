/**
 * Key builders. Trip state is keyed trip#leg#day, behind the interface a
 * key-value store will later use.
 *
 * The lifecycle of a key is a property of the key, not of the stage writing it,
 * so it is decided here and enforced in the store. CLAUDE.md states the rules;
 * classify() is where they become code.
 */

export type Lifecycle =
  | 'write-once'
  | 'append-only'
  | 'regenerable'
  | 'human-authored'
  | 'run-status';

const SEP = '#';

/** Key segments must not contain the separator or the state file becomes ambiguous. */
function seg(label: string, value: string): string {
  if (value.length === 0) {
    throw new Error(`key segment ${label} is empty`);
  }
  if (value.includes(SEP)) {
    throw new Error(`key segment ${label} contains "${SEP}": ${value}`);
  }
  return value;
}

export function tripPrefix(tripId: string): string {
  return `TRIP${SEP}${seg('tripId', tripId)}`;
}

// --- write-once: L1 lays these down and nothing else ever touches them -------

export function metaKey(tripId: string): string {
  return `${tripPrefix(tripId)}${SEP}META`;
}

export function legKey(tripId: string, legId: string): string {
  return `${tripPrefix(tripId)}${SEP}LEG${SEP}${seg('legId', legId)}`;
}

export function dayKey(tripId: string, legId: string, dayId: string): string {
  return `${legKey(tripId, legId)}${SEP}DAY${SEP}${seg('dayId', dayId)}`;
}

// --- append-only: research accumulates, keyed by as_of --------------------

/**
 * Re-running research adds a record; it never overwrites one. The prior
 * finding stays readable, which is what lets L5 say when the plan went stale.
 */
export function researchKey(tripId: string, legId: string, topic: string, asOf: string): string {
  return `${legKey(tripId, legId)}${SEP}RESEARCH${SEP}${seg('topic', topic)}${SEP}${seg('asOf', asOf)}`;
}

// --- append-only: the record of what ran ------------------------------------

/**
 * One record per run, keyed by the instant it started. Append-only for the
 * same reason research is: the point of keeping it is comparing a run against
 * the one before, and a key that overwrites can only ever show the last one.
 *
 * Not a planning input. No stage reads it and it says nothing about the trip —
 * but unlike RUN, dropping it is a real loss, so L6 refuses it as append-only
 * rather than as bookkeeping.
 */
export function telemetryKey(tripId: string, startedAt: string): string {
  return `${tripPrefix(tripId)}${SEP}TELEMETRY${SEP}${seg('startedAt', startedAt)}`;
}

/** Prefix for every recorded run of a trip. Pass to store.keys(). */
export function telemetryPrefix(tripId: string): string {
  return `${tripPrefix(tripId)}${SEP}TELEMETRY`;
}

// --- regenerable: overwrite freely ------------------------------------------

export function profileKey(tripId: string): string {
  return `${tripPrefix(tripId)}${SEP}PROFILE`;
}

export function matchKey(tripId: string): string {
  return `${tripPrefix(tripId)}${SEP}MATCH`;
}

export function requirementKey(tripId: string, slotRole: string): string {
  return `${tripPrefix(tripId)}${SEP}REQUIREMENT${SEP}${seg('slotRole', slotRole)}`;
}

// --- human-authored: survives refresh and replays into L4 -------------------

export function decisionKey(tripId: string, decisionId: string): string {
  return `${tripPrefix(tripId)}${SEP}DECISION${SEP}${seg('decisionId', decisionId)}`;
}

export function questionKey(tripId: string, questionId: string): string {
  return `${tripPrefix(tripId)}${SEP}QUESTION${SEP}${seg('questionId', questionId)}`;
}

// --- run-status: where a run has got to, and what it is waiting on ----------

/**
 * Overwritten freely by whoever drives the run, but not regenerable: no stage
 * produces it, so L6 must not be offered it as something to drop.
 */
export function runKey(tripId: string): string {
  return `${tripPrefix(tripId)}${SEP}RUN`;
}

// --- classification ---------------------------------------------------------

/**
 * Which lifecycle a key falls under. The store calls this before every write,
 * so a stage cannot quietly mutate an itinerary or clobber a research record.
 */
export function classify(key: string): Lifecycle {
  const parts = key.split(SEP);
  if (parts[0] !== 'TRIP' || parts.length < 3) {
    throw new Error(`not a trip-state key: ${key}`);
  }
  if (parts.includes('RESEARCH')) return 'append-only';
  if (parts.includes('DECISION') || parts.includes('QUESTION')) return 'human-authored';
  if (parts[2] === 'META' || parts[2] === 'LEG') return 'write-once';
  if (parts[2] === 'PROFILE' || parts[2] === 'MATCH' || parts[2] === 'REQUIREMENT') {
    return 'regenerable';
  }
  if (parts[2] === 'TELEMETRY' && parts.length === 4) return 'append-only';
  if (parts[2] === 'RUN' && parts.length === 3) return 'run-status';
  throw new Error(`unclassified key: ${key}`);
}

/** Every key under a trip, for reads that want a whole category. */
export function isUnder(key: string, prefix: string): boolean {
  return key === prefix || key.startsWith(prefix + SEP);
}

/**
 * A day key is nested under its leg key, so a prefix scan for legs also returns
 * every day. Day records carry a leg_id too, which makes the mistake silent
 * rather than loud. Filter on key shape, not on the value.
 */
export function isLegKey(key: string): boolean {
  const parts = key.split(SEP);
  return parts.length === 4 && parts[2] === 'LEG';
}

export function isDayKey(key: string): boolean {
  const parts = key.split(SEP);
  return parts.length === 6 && parts[2] === 'LEG' && parts[4] === 'DAY';
}

/** Prefix for every leg of a trip. Pass to store.keys() and filter with isLegKey. */
export function legsPrefix(tripId: string): string {
  return `${tripPrefix(tripId)}${SEP}LEG`;
}

export function questionsPrefix(tripId: string): string {
  return `${tripPrefix(tripId)}${SEP}QUESTION`;
}
