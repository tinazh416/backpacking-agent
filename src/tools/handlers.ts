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
} from '../schemas.js';
import type { Day, Itinerary, Leg, ProfileEntry, ResearchFinding } from '../types.js';
import {
  dayKey,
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

export type ToolResult =
  | { ok: true; summary: string; keysWritten: string[] }
  | { ok: false; error: string };

function fail(...lines: string[]): ToolResult {
  return { ok: false, error: lines.join(' ') };
}

/** Zod's own messages are field-shaped; prefix them so the model knows which payload failed. */
function parseOr(schema: ZodType, payload: unknown, tool: string): { data?: any; error?: string } {
  const parsed = schema.safeParse(payload);
  if (parsed.success) return { data: parsed.data };
  const issues = parsed.error.issues
    .map((i) => `${i.path.join('.') || '(root)'}: ${i.message}`)
    .join('; ');
  return { error: `${tool}: payload rejected. ${issues}. Fix these fields and call again.` };
}

function addDays(iso: string, n: number): string {
  const d = new Date(iso + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

// ---------------------------------------------------------------------------
// L1 — write_itinerary
// ---------------------------------------------------------------------------

export function writeItinerary(store: TripStore, payload: unknown): ToolResult {
  const { data, error } = parseOr(itinerarySchema, payload, 'write_itinerary');
  if (error) return fail(error);
  const it = data as Itinerary;

  if (store.has(metaKey(it.trip.trip_id))) {
    return fail(
      `write_itinerary: trip ${it.trip.trip_id} already has an itinerary, and META/LEG/DAY are write-once.`,
      'A change to the itinerary itself is a new trip. Use a different trip_id.',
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
  const tripId = it.trip.trip_id;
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
    const supplied = leg.equipment_provided_on_site.find(
      (s) => s.toLowerCase() === e.capability_needed.toLowerCase(),
    );
    if (supplied) {
      problems.push(
        `${e.day_id}: "${e.capability_needed}" is in equipment_provided_on_site for leg ${leg.leg_id} — drop this entry`,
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

export function recordQuestion(store: TripStore, tripId: string, payload: unknown): ToolResult {
  const { data, error } = parseOr(askUserSchema, payload, 'ask_user');
  if (error) return fail(error);
  const q = data as { question_id: string; question: string };

  const key = questionKey(tripId, q.question_id);
  if (store.has(key)) {
    return fail(
      `ask_user: question ${q.question_id} was already asked and is recorded so it is not re-asked.`,
      'Read it from state rather than asking again.',
    );
  }
  store.put(key, { ...data, status: 'deferred', asked_at: new Date().toISOString() }, 'L5');
  return { ok: true, summary: `question recorded: ${q.question_id}`, keysWritten: [key] };
}
