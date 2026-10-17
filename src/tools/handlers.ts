/**
 * Tool handlers.
 *
 * A handler error does not stop the agent loop — the SDK hands it back to the
 * model as a tool result. So the error text IS the repair instruction: name the
 * field and the day, say what to do, never return a bare exception.
 *
 * Zod checks shape. Everything here that needs knowledge of the itinerary —
 * day coverage, date alignment, whether a finding contradicts what L1 declared,
 * whether a capability was already supplied on site — is a check against the
 * store, because a schema cannot see the trip.
 */

import type { ZodType } from 'zod';
import {
  itinerarySchema,
  profileSchema,
  researchBatchSchema,
  askUserSchema,
  decisionSchema,
  openStatementSchema,
} from '../schemas.js';
import { slotLabel } from '../types.js';
import type { Day, Decision, Itinerary, Leg, ProfileEntry, Question, ResearchFinding } from '../types.js';
import {
  dayKey,
  decisionKey,
  tripPrefix,
  isDayKey,
  isLegKey,
  legKey,
  legsPrefix,
  metaKey,
  profileKey,
  questionKey,
  researchKey,
} from '../store/keys.js';
import type { TripStore } from '../store/store.js';
import { whyNotApplicable } from '../l4/inventory.js';

export type ToolResult =
  | { ok: true; summary: string; keysWritten: string[] }
  | { ok: false; error: string };

function fail(...lines: string[]): ToolResult {
  return { ok: false, error: lines.join(' ') };
}

/**
 * Zod's own messages are field-shaped; prefix them so the model knows which
 * payload failed.
 *
 * Enum failures get collapsed. Zod spells out every permitted value, which for
 * the 57-member equipment slot vocabulary is around a thousand characters per
 * bad element — and a tool error is a repair instruction the model has to read,
 * so burying the instruction in a wall of options makes it less repairable, not
 * more. Name the field and the offending value; the vocabulary is already in
 * the task message.
 */
/** Zod reports the path but not the offending value, so read it off the payload. */
function valueAt(payload: unknown, path: PropertyKey[]): unknown {
  let cursor: any = payload;
  for (const step of path) {
    if (cursor === null || cursor === undefined) return undefined;
    cursor = cursor[step];
  }
  return cursor;
}

function compactIssue(path: string, message: string, received: unknown): string {
  const enumMatch = /^Invalid option: expected one of (.+)$/.exec(message);
  if (enumMatch) {
    const count = enumMatch[1].split('|').length;
    const got = typeof received === 'string' ? `"${received}"` : 'this value';
    return `${path}: ${got} is not one of the ${count} permitted values`;
  }
  return `${path}: ${message}`;
}

function parseOr(schema: ZodType, payload: unknown, tool: string): { data?: any; error?: string } {
  const parsed = schema.safeParse(payload);
  if (parsed.success) return { data: parsed.data };
  // Cap the list too: twenty field errors is already past the point of being
  // actionable, and the model can call again once it has fixed those.
  const all = parsed.error.issues.map((i) =>
    compactIssue(i.path.join('.') || '(root)', i.message, valueAt(payload, i.path)),
  );
  const shown = all.slice(0, 20).join('; ');
  const more = all.length > 20 ? ` (and ${all.length - 20} more)` : '';
  return { error: `${tool}: payload rejected. ${shown}${more}. Fix these fields and call again.` };
}

function addDays(iso: string, n: number): string {
  const d = new Date(iso + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

// ---------------------------------------------------------------------------
// L1 — write_itinerary
// ---------------------------------------------------------------------------

/**
 * Three fields the trip text cannot supply and research cannot discover, so
 * they must be asked. The question_ids are fixed because the check below looks
 * for them by name: a prompt can be ignored, a handler check cannot.
 */
export const REQUIRED_ELICITATIONS: { id: string; field: string }[] = [
  { id: 'bag-capacity', field: 'trip.bag_capacity_grams' },
  { id: 'laundry-preference', field: 'trip.laundry_preference' },
  { id: 'rental-openness', field: 'trip.rental_openness' },
];

export function writeItinerary(store: TripStore, tripId: string, payload: unknown): ToolResult {
  const { data, error } = parseOr(itinerarySchema, payload, 'write_itinerary');
  if (error) return fail(error);
  const it = data as Itinerary;

  // The trip_id belongs to the caller, not to the payload.
  //
  // It used to be read off the payload, and every other key in this handler
  // followed it. A model that changed it — because the write-once message told
  // it to — moved the itinerary to a trip_id under which nothing else existed:
  // the elicited answers stayed filed under the real one, so the check below
  // failed forever, and ask_user could not repair it because ask_user writes
  // under the caller's id too. Four calls, no way out. Pin it here.
  if (it.trip.trip_id !== tripId) {
    return fail(
      `write_itinerary: trip.trip_id is "${it.trip.trip_id}" but this run is planning "${tripId}".`,
      `Set trip.trip_id to "${tripId}" and call again.`,
      'The trip_id is fixed by the caller. Elicited answers, research and every downstream key are filed under it; a fork strands them and nothing can be written under the new one.',
    );
  }

  // Elicit rather than assume. Checked here rather than trusted to the prompt.
  const required = REQUIRED_ELICITATIONS.map((r) => ({
    ...r,
    question: store.get<Question>(questionKey(tripId, r.id)),
  }));
  const neverAsked = required.filter((r) => !r.question);
  // Asked, and the traveller did not answer. ask_user will not put a recorded
  // question a second time, so telling the model to ask again is telling it to
  // loop. Say the run cannot complete instead.
  const unanswered = required.filter((r) => r.question && r.question.status !== 'answered');

  if (neverAsked.length > 0) {
    return fail(
      `write_itinerary: ${neverAsked.map((r) => r.field).join(', ')} ${neverAsked.length === 1 ? 'was' : 'were'} never elicited.`,
      `Call ask_user once for each, using question_id ${neverAsked.map((r) => `"${r.id}"`).join(', ')}, then call write_itinerary again.`,
      'These are not publicly knowable and must not be defaulted.',
    );
  }
  if (unanswered.length > 0) {
    return fail(
      `write_itinerary: ${unanswered.map((r) => `${r.field} (${r.question!.status})`).join(', ')} — asked, not answered.`,
      'These cannot be defaulted and a recorded question is never re-asked, so no further call can clear this.',
      'Stop calling write_itinerary. Say in your final message which fields the traveller still has to supply.',
    );
  }

  if (store.has(metaKey(tripId))) {
    return fail(
      `write_itinerary: trip ${tripId} already has an itinerary, and META/LEG/DAY are write-once.`,
      'No payload can clear this and the trip_id is not yours to change.',
      `Stop calling write_itinerary and say so: re-extracting needs the operator to clear state/${tripId}.json or run under a different trip id.`,
    );
  }

  const legIds = new Set(it.legs.map((l) => l.leg_id));
  if (legIds.size !== it.legs.length) {
    return fail('write_itinerary: duplicate leg_id. Every leg needs a distinct id.');
  }

  const legDurationTotal = it.legs.reduce((n, l) => n + l.duration_days, 0);
  if (legDurationTotal !== it.trip.duration_days) {
    return fail(
      `write_itinerary: leg durations sum to ${legDurationTotal} but trip.duration_days is ${it.trip.duration_days}.`,
      'Either the trip length or a leg length is wrong. Do not pad a leg to make the arithmetic work — if the source text is contradictory, record it and ask.',
    );
  }

  if (it.days.length !== it.trip.duration_days) {
    return fail(
      `write_itinerary: ${it.days.length} day records for a ${it.trip.duration_days}-day trip.`,
      'Emit exactly one day record per day, including transit days.',
    );
  }

  // Days must line up with the leg they claim, day by day.
  const problems: string[] = [];
  const seenDayIds = new Set<string>();
  const byLeg = new Map<string, Day[]>();

  for (const day of it.days) {
    if (seenDayIds.has(day.day_id)) problems.push(`duplicate day_id ${day.day_id}`);
    seenDayIds.add(day.day_id);
    if (!legIds.has(day.leg_id)) {
      problems.push(`${day.day_id}: leg_id ${day.leg_id} is not a declared leg`);
      continue;
    }
    const bucket = byLeg.get(day.leg_id) ?? [];
    bucket.push(day);
    byLeg.set(day.leg_id, bucket);
  }

  for (const leg of it.legs) {
    const days = (byLeg.get(leg.leg_id) ?? []).sort((a, b) => a.date.localeCompare(b.date));
    if (days.length !== leg.duration_days) {
      problems.push(
        `leg ${leg.leg_id}: ${days.length} day records for a ${leg.duration_days}-day leg`,
      );
      continue;
    }
    days.forEach((day, i) => {
      const expected = addDays(leg.start_date, i);
      if (day.date !== expected) {
        problems.push(`${day.day_id}: date ${day.date}, expected ${expected} for leg ${leg.leg_id}`);
      }
    });
  }

  // Legs must be contiguous across the trip, or a day belongs to nothing.
  const ordered = [...it.legs].sort((a, b) => a.start_date.localeCompare(b.start_date));
  if (ordered[0].start_date !== it.trip.start_date) {
    problems.push(
      `first leg starts ${ordered[0].start_date} but the trip starts ${it.trip.start_date}`,
    );
  }
  for (let i = 1; i < ordered.length; i++) {
    const expected = addDays(ordered[i - 1].start_date, ordered[i - 1].duration_days);
    if (ordered[i].start_date !== expected) {
      problems.push(
        `leg ${ordered[i].leg_id} starts ${ordered[i].start_date}, expected ${expected} — legs must be contiguous with no gap or overlap`,
      );
    }
  }

  if (problems.length > 0) {
    return fail(`write_itinerary: ${problems.join('; ')}.`, 'Correct these and call again.');
  }

  const written: string[] = [];
  store.put(metaKey(tripId), it.trip, 'L1');
  written.push(metaKey(tripId));
  for (const leg of it.legs) {
    store.put(legKey(tripId, leg.leg_id), leg, 'L1');
    written.push(legKey(tripId, leg.leg_id));
  }
  for (const day of it.days) {
    store.put(dayKey(tripId, day.leg_id, day.day_id), day, 'L1');
    written.push(dayKey(tripId, day.leg_id, day.day_id));
  }

  return {
    ok: true,
    summary: `itinerary: ${it.legs.length} legs, ${it.days.length} days, pattern ${it.trip.pattern}`,
    keysWritten: written,
  };
}

// ---------------------------------------------------------------------------
// L2 — write_research
// ---------------------------------------------------------------------------

export function writeResearch(store: TripStore, tripId: string, payload: unknown): ToolResult {
  const { data, error } = parseOr(researchBatchSchema, payload, 'write_research');
  if (error) return fail(error);
  const batch = data as { leg_id: string; topic: string; as_of: string; findings: ResearchFinding[] };

  const leg = store.get<Leg>(legKey(tripId, batch.leg_id));
  if (!leg) {
    return fail(
      `write_research: leg ${batch.leg_id} is not in the itinerary L1 wrote.`,
      'Read the itinerary and use one of its leg_ids.',
    );
  }

  const today = new Date().toISOString().slice(0, 10);
  if (batch.as_of > today) {
    return fail(
      `write_research: as_of ${batch.as_of} is in the future.`,
      `Use the date the finding was retrieved (${today}).`,
    );
  }

  const legDayIds = new Set(
    store
      .keys(legKey(tripId, batch.leg_id))
      .filter(isDayKey)
      .map((k) => store.get<Day>(k)!.day_id),
  );

  const problems: string[] = [];
  for (const f of batch.findings) {
    if (f.leg_id !== batch.leg_id) {
      problems.push(`finding on topic ${f.topic}: leg_id ${f.leg_id} does not match the batch leg ${batch.leg_id}`);
    }
    if (f.day_id !== null && !legDayIds.has(f.day_id)) {
      problems.push(`${f.day_id}: not a day of leg ${batch.leg_id}`);
    }
    if (f.as_of !== batch.as_of) {
      problems.push(`finding on topic ${f.topic}: as_of ${f.as_of} does not match the batch as_of ${batch.as_of}`);
    }
  }

  // A forecast that reaches beyond forecast range is climatology wearing a
  // forecast label, and L3 would wrongly commit on it.
  const horizonDays = Math.round(
    (Date.parse(leg.start_date) - Date.parse(batch.as_of)) / 86_400_000,
  );
  const forecasts = batch.findings.filter((f) => f.source === 'forecast');
  if (forecasts.length > 0 && horizonDays > 14) {
    problems.push(
      `source "forecast" on leg ${batch.leg_id}, which starts ${horizonDays} days after as_of — beyond forecast range`,
    );
  }

  if (problems.length > 0) {
    return fail(
      `write_research: ${problems.join('; ')}.`,
      'Correct these and call again. If a finding is climatology, mark it climatology and lower confidence rather than relabelling the date.',
    );
  }

  const key = researchKey(tripId, batch.leg_id, batch.topic, batch.as_of);
  if (store.has(key)) {
    return fail(
      `write_research: ${key} already exists and research is append-only.`,
      'Re-running research adds a record under a new as_of; it never overwrites one. The prior finding must stay readable.',
    );
  }

  store.put(key, batch, 'L2');
  return {
    ok: true,
    summary: `research: leg ${batch.leg_id}, topic ${batch.topic}, ${batch.findings.length} findings as of ${batch.as_of}`,
    keysWritten: [key],
  };
}

// ---------------------------------------------------------------------------
// L3 — write_profile
// ---------------------------------------------------------------------------


/**
 * One leg's share of the profile. Validated, returned, and NOT written.
 *
 * L3 fans out across legs, and a profile is a single trip-wide key written
 * invalidate-then-put. Six concurrent calls to `write_profile` would each
 * clobber the others and the last one would win — silent data loss rather
 * than an error. So a per-leg call validates its own leg and hands the
 * entries back; the caller concatenates and writes once through
 * `write_profile`, whose trip-wide coverage check is the re-assert.
 *
 * The checks here are the same two, narrowed: netting against this leg's
 * supplied equipment, and coverage of this leg's days. They exist so the
 * model repairs its own leg while it still has the context to, instead of
 * the whole fan-out failing at the end on a day it can no longer see.
 */
export type LegProfileResult =
  | { ok: true; summary: string; entries: ProfileEntry[] }
  | { ok: false; error: string };

export function validateLegProfile(
  store: TripStore,
  tripId: string,
  legId: string,
  payload: unknown,
): LegProfileResult {
  const { data, error } = parseOr(profileSchema, payload, 'write_leg_profile');
  if (error) return { ok: false, error };
  const entries = (data as { entries: ProfileEntry[] }).entries;

  const leg = store.get<Leg>(legKey(tripId, legId));
  if (!leg) return { ok: false, error: `write_leg_profile: no leg "${legId}" on this trip.` };

  const legDays = store
    .keys(legKey(tripId, legId))
    .filter(isDayKey)
    .map((k) => store.get<Day>(k)!);
  if (legDays.length === 0) {
    return { ok: false, error: `write_leg_profile: leg ${legId} has no days. L1 must run first.` };
  }
  const own = new Set(legDays.map((d) => d.day_id));

  const problems: string[] = [];
  const covered = new Set<string>();

  for (const e of entries) {
    if (!own.has(e.day_id)) {
      // Naming the other leg matters: the likely mistake is answering for the
      // whole trip, and "not a day in this trip" would send the model looking
      // for a typo instead.
      problems.push(
        `${e.day_id}: not a day of leg ${legId}. This call covers only ${legId}; another call covers that day.`,
      );
      continue;
    }
    covered.add(e.day_id);

    // Same netting rule as the trip-wide write, against this leg only. A leg
    // that issues skis generates none of them on any of its days.
    if (leg.equipment_provided_on_site.includes(e.capability_needed)) {
      problems.push(
        `${e.day_id}: ${e.capability_needed} (${slotLabel(e.capability_needed)}) is in equipment_provided_on_site for ${legId} — drop this entry`,
      );
    }
  }

  const uncovered = [...own].filter((d) => !covered.has(d));
  if (uncovered.length > 0) {
    problems.push(`no profile entry for day(s) ${uncovered.join(', ')}`);
  }

  if (problems.length > 0) {
    return {
      ok: false,
      error:
        `write_leg_profile: ${problems.join('; ')}. ` +
        `Every day of ${legId} needs at least one entry, and supplied equipment is subtracted first.`,
    };
  }

  return {
    ok: true,
    summary: `${legId}: ${entries.length} entries across ${covered.size} day(s)`,
    entries,
  };
}
export function writeProfile(store: TripStore, tripId: string, payload: unknown): ToolResult {
  const { data, error } = parseOr(profileSchema, payload, 'write_profile');
  if (error) return fail(error);
  const entries = (data as { entries: ProfileEntry[] }).entries;

  // Filter on key shape. Day records are nested under their leg key and carry a
  // leg_id of their own, so a value-shape check would quietly treat them as legs.
  const legs = store
    .keys(legsPrefix(tripId))
    .filter(isLegKey)
    .map((k) => store.get<Leg>(k)!);
  const dayToLeg = new Map<string, Leg>();
  for (const leg of legs) {
    for (const k of store.keys(legKey(tripId, leg.leg_id)).filter(isDayKey)) {
      dayToLeg.set(store.get<Day>(k)!.day_id, leg);
    }
  }

  if (dayToLeg.size === 0) {
    return fail('write_profile: no days in trip state. L1 must run before L3.');
  }

  const problems: string[] = [];
  const covered = new Set<string>();

  for (const e of entries) {
    const leg = dayToLeg.get(e.day_id);
    if (!leg) {
      problems.push(`${e.day_id}: not a day in this trip`);
      continue;
    }
    covered.add(e.day_id);

    // The netting rule, enforced where it cannot be argued with. A capability
    // the leg supplies and reclaims must never become a requirement — that is
    // the failure that produces a wrong answer rather than a missing one.
    //
    // Both sides are EquipmentSlot members, so this is set membership. It used
    // to be a case-insensitive string compare, and "boots" quietly failed to
    // match "ski boots" for three all-inclusive weeks.
    if (leg.equipment_provided_on_site.includes(e.capability_needed)) {
      problems.push(
        `${e.day_id}: ${e.capability_needed} (${slotLabel(e.capability_needed)}) is in equipment_provided_on_site for leg ${leg.leg_id} — drop this entry`,
      );
    }
  }

  const uncovered = [...dayToLeg.keys()].filter((d) => !covered.has(d));
  if (uncovered.length > 0) {
    const shown = uncovered.slice(0, 8).join(', ');
    const more = uncovered.length > 8 ? ` and ${uncovered.length - 8} more` : '';
    problems.push(`no profile entry for day(s) ${shown}${more}`);
  }

  if (problems.length > 0) {
    return fail(
      `write_profile: ${problems.join('; ')}.`,
      'Every day needs at least one entry, and supplied equipment is subtracted before requirements are generated.',
    );
  }

  const key = profileKey(tripId);
  if (store.has(key)) store.invalidate(key);
  store.put(key, entries, 'L3');
  return {
    ok: true,
    summary: `profile: ${entries.length} entries across ${covered.size} days`,
    keysWritten: [key],
  };
}

// ---------------------------------------------------------------------------
// L1 / L5 — ask_user
// ---------------------------------------------------------------------------

/**
 * Puts the question to the person and records the outcome. `null` from the
 * asker means deferred: state is left unchanged apart from the record, so the
 * question is not asked again.
 */
export type Asker = (q: {
  question_id: string;
  question: string;
  finding: string;
  what_it_changes: string;
  options?: string[];
  deferrable: boolean;
}) => Promise<string | null>;

export async function askUser(
  store: TripStore,
  tripId: string,
  payload: unknown,
  asker: Asker,
  writtenBy = 'L1',
): Promise<ToolResult & { answer?: string | null }> {
  const { data, error } = parseOr(askUserSchema, payload, 'ask_user');
  if (error) return fail(error);
  const q = data as Parameters<Asker>[0];

  // Whether one of the three required fields is deferrable is not the model's
  // call. write_itinerary refuses the itinerary without them and a deferred
  // question is never re-asked, so accepting a deferral here ends the stage —
  // and it ends it several calls later, at a rejection nothing can repair.
  if (REQUIRED_ELICITATIONS.some((r) => r.id === q.question_id)) {
    q.deferrable = false;
  }

  const key = questionKey(tripId, q.question_id);
  let existing = store.get<Question>(key);

  // A question already asked under a different id is still already asked. The
  // id guard alone let L5 ask "Do both pairs need to travel, or can the hiking
  // boots be your only footwear?" twice, as footwear-two-pairs and
  // footwear-two-pairs-2. Rationing questions means rationing the questions,
  // not the identifiers.
  if (!existing) {
    const normalise = (t: string) => t.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
    const asked = normalise(q.question);
    for (const k of store.keys(`${tripPrefix(tripId)}#QUESTION`)) {
      const other = store.get<Question>(k);
      if (other && normalise(other.asked) === asked) {
        existing = other;
        break;
      }
    }
  }

  if (existing) {
    // Rationed and never re-asked. A declined question stays declined.
    return {
      ok: true,
      summary:
        existing.status === 'answered'
          ? `already answered: ${existing.answer}`
          : `already ${existing.status}; not re-asking`,
      keysWritten: [],
      answer: existing.answer ?? null,
    };
  }

  const answer = await asker(q);
  const record: Question = {
    question_id: q.question_id,
    asked: q.question,
    status: answer === null ? 'deferred' : 'answered',
    answer: answer ?? undefined,
    asked_at: new Date().toISOString(),
  };
  // QUESTION keys are human-authored and survive a refresh, so overwrite is not
  // a lifecycle violation; the store treats them accordingly.
  store.put(key, { ...record, finding: q.finding, what_it_changes: q.what_it_changes }, writtenBy);

  return {
    ok: true,
    summary: answer === null ? `deferred: ${q.question_id}` : `answered: ${answer}`,
    keysWritten: [key],
    answer,
  };
}

// ---------------------------------------------------------------------------
// L5 — record_decision
// ---------------------------------------------------------------------------

/**
 * A decision the traveller made. Human-authored, so it survives every
 * regeneration downstream and replays into L4 rather than being re-derived.
 * That is what makes a resolution durable instead of a single turn.
 */
export function recordDecision(
  store: TripStore,
  tripId: string,
  payload: unknown,
  /** Item ids the wardrobe knows. Only the caller can see the wardrobe file. */
  knownItemIds: Set<string> = new Set(),
): ToolResult {
  const { data, error } = parseOr(decisionSchema, payload, 'record_decision');
  if (error) return fail(error);
  const d = data as Decision;

  // An inventory correction that cannot be applied is the traveller's
  // information half-captured. Refuse it now, with the missing fields named,
  // rather than storing something L4 will silently skip.
  const r = d.resolves;
  if (r && 'target' in r && r.target === 'inventory_update') {
    const why = whyNotApplicable(
      {
        item_id: r.item_id,
        action: r.action,
        quantity: r.quantity,
        reasoning: r.reasoning,
        attributes: r.attributes,
        decision_id: d.decision_id,
      },
      knownItemIds,
    );
    if (why) {
      const known = [...knownItemIds].slice(0, 12).join(', ');
      return fail(
        `record_decision: ${why}`,
        knownItemIds.size > 0 ? `Known item_ids include: ${known}.` : '',
      );
    }
  }

  const key = decisionKey(tripId, d.decision_id);
  const existing = store.get<Decision>(key);
  store.put(key, { ...d, decided_at: new Date().toISOString() }, 'L5');

  return {
    ok: true,
    summary: existing
      ? `decision ${d.decision_id} changed from "${existing.choice}" to "${d.choice}"`
      : `decision recorded: ${d.subject} -> ${d.choice}`,
    keysWritten: [key],
  };
}

// ---------------------------------------------------------------------------
// L5 — record_open_statement
// ---------------------------------------------------------------------------

/**
 * Something the traveller volunteered that maps to no decision target.
 *
 * This exists because the alternative is worse than doing nothing: classifying
 * a statement, finding no home for it, and moving on is still losing it — only
 * now with a step that looks like diligence. An open question is visible in the
 * plan, survives every re-plan like any other QUESTION key, and costs nothing
 * against the question budget because nobody is being asked anything.
 */
export function recordOpenStatement(
  store: TripStore,
  tripId: string,
  payload: unknown,
): ToolResult {
  const { data, error } = parseOr(openStatementSchema, payload, 'record_open_statement');
  if (error) return fail(error);
  const s = data as { question_id: string; statement: string; why_unclassified: string };

  const key = questionKey(tripId, s.question_id);
  if (store.has(key)) {
    return { ok: true, summary: `already recorded: ${s.question_id}`, keysWritten: [] };
  }

  const record: Question = {
    question_id: s.question_id,
    asked: s.statement,
    status: 'open',
    asked_at: new Date().toISOString(),
  };
  store.put(key, { ...record, why_unclassified: s.why_unclassified }, 'L5');

  return {
    ok: true,
    summary: `recorded as an open question: ${s.statement.slice(0, 80)}`,
    keysWritten: [key],
  };
}
