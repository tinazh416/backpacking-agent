/**
 * The per-leg profile call, and the invariant that survives splitting it.
 *
 * L3 used to be one call for the whole trip, and `write_profile` rejected
 * anything that did not cover every day of it. That check is what caught a
 * missing day. Fanning the stage out across legs dissolves it into six checks
 * that each see a sixth of the trip — so the per-leg tool validates its own
 * leg, and the caller re-asserts full coverage through `write_profile` before
 * anything is stored.
 *
 * These tests are about the second half of that: that a leg cannot answer for
 * another leg, that netting still bites per leg, and that a short profile is
 * refused rather than written for L4 to join against.
 */

import { describe, expect, it } from 'vitest';
import { validateLegProfile, writeProfile } from '../src/tools/handlers.js';
import { isWarm } from '../src/telemetry.js';
import { TripStore } from '../src/store/store.js';
import { dayKey, legKey, metaKey, profileKey } from '../src/store/keys.js';
import type { Day, Leg, ProfileEntry, StageTelemetry } from '../src/types.js';

const T = 'trip';

function leg(id: string, supplied: Leg['equipment_provided_on_site'] = []): Leg {
  return {
    leg_id: id,
    trip_id: T,
    location: id,
    start_date: '2026-11-22',
    duration_days: 2,
    role: 'base',
    accommodation: 'hostel',
    climate_band: 'cool_wet',
    laundry_access: 'possible',
    carry_mode: 'all_carried',
    daily_load: 'daypack_only',
    equipment_provided_on_site: supplied,
  } as Leg;
}

function day(legId: string, dayId: string): Day {
  return {
    day_id: dayId,
    leg_id: legId,
    date: '2026-11-22',
    activity_type: ['city'],
    elevation_band: 'lowland',
    exposure: 'sheltered',
  } as Day;
}

function entry(dayId: string, slot = 'everyday_top'): ProfileEntry {
  return {
    day_id: dayId,
    capability_needed: slot as ProfileEntry['capability_needed'],
    necessity: 'required',
    rationale: 'because the day needs it',
    confidence: 0.8,
  };
}

/** Two legs, two days each. Enough to tell "my leg" from "the trip". */
function seeded(suppliedOnA: Leg['equipment_provided_on_site'] = []): TripStore {
  const store = new TripStore(T, 'state-test-never-written');
  store.put(metaKey(T), { trip_id: T }, 'L1');
  store.put(legKey(T, 'a'), leg('a', suppliedOnA), 'L1');
  store.put(legKey(T, 'b'), leg('b'), 'L1');
  store.put(dayKey(T, 'a', 'a1'), day('a', 'a1'), 'L1');
  store.put(dayKey(T, 'a', 'a2'), day('a', 'a2'), 'L1');
  store.put(dayKey(T, 'b', 'b1'), day('b', 'b1'), 'L1');
  store.put(dayKey(T, 'b', 'b2'), day('b', 'b2'), 'L1');
  return store;
}

describe('validateLegProfile', () => {
  it('accepts a leg that covers its own days and writes nothing', () => {
    const store = seeded();
    const r = validateLegProfile(store, T, 'a', { entries: [entry('a1'), entry('a2')] });
    expect(r.ok).toBe(true);
    // The whole point of returning rather than writing: six concurrent calls
    // to one invalidate-then-put key would clobber each other silently.
    expect(store.has(profileKey(T))).toBe(false);
  });

  it('refuses a day belonging to another leg, and says which call owns it', () => {
    const store = seeded();
    const r = validateLegProfile(store, T, 'a', { entries: [entry('a1'), entry('a2'), entry('b1')] });
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.error).toContain('b1');
    // "not a day in this trip" would send the model hunting for a typo. The
    // likely mistake is answering for the whole trip, so name that.
    expect(r.error).toMatch(/another call covers that day/);
  });

  it('refuses a short leg, naming the uncovered day', () => {
    const store = seeded();
    const r = validateLegProfile(store, T, 'a', { entries: [entry('a1')] });
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.error).toContain('a2');
  });

  it('still subtracts what the leg supplies', () => {
    // The rule whose violation produces a wrong answer rather than a missing
    // one. Narrowed to one leg by the split, never loosened.
    const store = seeded(['everyday_top'] as Leg['equipment_provided_on_site']);
    const r = validateLegProfile(store, T, 'a', { entries: [entry('a1'), entry('a2')] });
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.error).toMatch(/equipment_provided_on_site/);
  });

  it('does not care what another leg supplies', () => {
    // Each call sees only its own leg's equipment, which makes the split
    // narrower than the trip-wide call rather than looser.
    const store = seeded(['everyday_top'] as Leg['equipment_provided_on_site']);
    const r = validateLegProfile(store, T, 'b', { entries: [entry('b1'), entry('b2')] });
    expect(r.ok).toBe(true);
  });

  it('refuses a leg that is not on the trip', () => {
    const store = seeded();
    const r = validateLegProfile(store, T, 'nope', { entries: [entry('a1')] });
    expect(r.ok).toBe(false);
  });
});

describe('the coverage re-assert', () => {
  it('REFUSES A SHORT PROFILE rather than letting L4 join against it', () => {
    // What the single trip-wide call used to guarantee. If one leg's call
    // fails twice, the concatenation is short, and this is the check that
    // turns that into a failed stage instead of a plan missing two days.
    const store = seeded();
    const onlyLegA = [entry('a1'), entry('a2')];
    const written = writeProfile(store, T, { entries: onlyLegA });
    expect(written.ok).toBe(false);
    if (written.ok) return;
    expect(written.error).toMatch(/b1|b2/);
    expect(store.has(profileKey(T))).toBe(false);
  });

  it('accepts the concatenation of every leg', () => {
    const store = seeded();
    const a = validateLegProfile(store, T, 'a', { entries: [entry('a1'), entry('a2')] });
    const b = validateLegProfile(store, T, 'b', { entries: [entry('b1'), entry('b2')] });
    expect(a.ok && b.ok).toBe(true);
    if (!a.ok || !b.ok) return;
    const written = writeProfile(store, T, { entries: [...a.entries, ...b.entries] });
    expect(written.ok).toBe(true);
    expect(store.get<ProfileEntry[]>(profileKey(T))).toHaveLength(4);
  });
});

describe('isWarm', () => {
  const s = (stage: string, model: boolean): Pick<StageTelemetry, 'stage' | 'model'> => ({
    stage,
    model,
  });

  it('calls a run cold only when L1 actually built the itinerary', () => {
    expect(isWarm([s('L1', true), s('L2', true)])).toBe(false);
  });

  it('calls a pipeline run warm when L1 short-circuited on existing state', () => {
    // The case that prompted the flag: L1 returns early when META exists, so a
    // full-pipeline run over an existing trip looks complete and is not.
    expect(isWarm([s('L1', false), s('L2', true)])).toBe(true);
  });

  it('calls a resume warm, because L1 never ran at all', () => {
    expect(isWarm([s('L3', true), s('L4', false)])).toBe(true);
  });
});
