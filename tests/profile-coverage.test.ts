/**
 * `write_profile` covers the whole trip or refuses, and a run knows whether it
 * built its own itinerary.
 *
 * The coverage check is the invariant that catches a missing day. It was
 * nearly lost: L3 was split into one call per leg, which would have dissolved
 * one trip-wide check into six that each saw a sixth of the trip. The split
 * was measured and reverted (see `src/stages/l3.ts`), so the check is back to
 * being the only thing standing between a short profile and L4 joining against
 * it without complaint.
 *
 * The per-leg validator and its tests live on the `per-leg-l3` branch. They are
 * not here because a second implementation of the netting and coverage rules
 * that nothing calls is the `registry.ts` mistake — it reads as authoritative
 * and drifts.
 */

import { describe, expect, it } from 'vitest';
import { writeProfile } from '../src/tools/handlers.js';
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

/** Two legs, two days each. */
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

describe('write_profile coverage', () => {
  it('REFUSES A SHORT PROFILE rather than letting L4 join against it', () => {
    const store = seeded();
    const written = writeProfile(store, T, { entries: [entry('a1'), entry('a2')] });
    expect(written.ok).toBe(false);
    if (written.ok) return;
    expect(written.error).toMatch(/b1|b2/);
    expect(store.has(profileKey(T))).toBe(false);
  });

  it('names the uncovered day, because the error is the repair instruction', () => {
    const store = seeded();
    const written = writeProfile(store, T, {
      entries: [entry('a1'), entry('a2'), entry('b1')],
    });
    expect(written.ok).toBe(false);
    if (written.ok) return;
    expect(written.error).toContain('b2');
  });

  it('subtracts what the leg supplies, naming the day and the slot', () => {
    // The rule whose violation produces a wrong answer rather than a missing
    // one: a leg that issues the thing must not generate a requirement for it.
    const store = seeded(['everyday_top'] as Leg['equipment_provided_on_site']);
    const written = writeProfile(store, T, {
      entries: [entry('a1'), entry('a2'), entry('b1'), entry('b2')],
    });
    expect(written.ok).toBe(false);
    if (written.ok) return;
    expect(written.error).toMatch(/equipment_provided_on_site/);
    expect(written.error).toContain('a1');
  });

  it('accepts a profile covering every day', () => {
    const store = seeded();
    const written = writeProfile(store, T, {
      entries: [entry('a1'), entry('a2'), entry('b1'), entry('b2')],
    });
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
