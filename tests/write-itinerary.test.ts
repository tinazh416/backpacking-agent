/**
 * write_itinerary's rejection paths.
 *
 * These exist because of a real deadlock. L1 sent a first payload with an empty
 * `legs` array; the MCP layer rejected it with ten kilobytes of serialised Zod
 * internals; the model read that as evidence the trip_id had been burned,
 * forked the trip_id, and from there nothing it could send would ever be
 * accepted — the elicited answers were filed under the original id, and
 * ask_user writes under the original id too. Four calls, then it gave up.
 *
 * So the tests here are about the messages, not just the booleans. Every
 * rejection has to be a repair instruction the model can act on, or a clear
 * statement that no further call will help. A rejection that is neither is what
 * produced the deadlock.
 */

import { describe, expect, it } from 'vitest';
import { REQUIRED_ELICITATIONS, askUser, writeItinerary } from '../src/tools/handlers.js';
import { itineraryToolShape } from '../src/schemas.js';
import { z } from 'zod';
import { TripStore } from '../src/store/store.js';
import { questionKey } from '../src/store/keys.js';
import type { Day, Leg, Trip } from '../src/types.js';

const TRIP_ID = 'test-trip';

// --- payload builders ------------------------------------------------------

function trip(overrides: Partial<Trip> = {}): Trip {
  return {
    trip_id: TRIP_ID,
    name: 'Test trip',
    start_date: '2026-09-12',
    duration_days: 2,
    party_size: 1,
    bag_capacity_grams: 14000,
    pattern: 'hub_and_spoke',
    laundry_preference: 'none on this trip',
    rental_openness: 'open to renting',
    traveller: {
      nationality: 'Canadian',
      residence: 'Austin, Texas',
      plug_standard_home: 'Type A/B, 120 V',
    },
    work: {
      mode: 'none',
      home_timezone: 'America/Chicago',
      trip_timezone: 'America/Los_Angeles',
      offset_hours: -2,
      required_hours_local: 'none',
      work_legs: [],
      video_calls: false,
      days_off: [],
      hard_requirements: [],
    },
    entry: {
      regime: 'domestic',
      allowance: 'n/a',
      days_used_this_trip: 0,
      visa_required: false,
      passport_validity_required: 'n/a',
      authorisations: [],
    },
    scopeFlags: [],
    ...overrides,
  } as Trip;
}

function leg(overrides: Partial<Leg> = {}): Leg {
  return {
    leg_id: 'leg-1',
    trip_id: TRIP_ID,
    location: 'Somewhere',
    start_date: '2026-09-12',
    duration_days: 2,
    role: 'base',
    accommodation: 'tent',
    climate_band: 'cool_wet',
    laundry_access: 'none',
    carry_mode: 'all_carried',
    equipment_provided_on_site: [],
    daily_load: 'full_pack',
    ...overrides,
  } as Leg;
}

function day(date: string, overrides: Partial<Day> = {}): Day {
  return {
    day_id: `day-${date}`,
    leg_id: 'leg-1',
    date,
    activity_type: ['transit'],
    elevation_band: 'montane',
    exposure: 'sheltered',
    ...overrides,
  } as Day;
}

function itinerary(overrides: Record<string, unknown> = {}) {
  return {
    trip: trip(),
    legs: [leg()],
    days: [day('2026-09-12'), day('2026-09-13')],
    ...overrides,
  };
}

/** A store with the three required elicitations already answered. */
function storeWithAnswers(tripId = TRIP_ID): TripStore {
  const store = new TripStore(tripId, 'state-test-never-written');
  for (const r of REQUIRED_ELICITATIONS) {
    store.put(
      questionKey(tripId, r.id),
      { question_id: r.id, asked: r.field, status: 'answered', answer: 'answered in a test' },
      'L1',
    );
  }
  return store;
}

// --- the declared shape does not reject ------------------------------------

describe('the tool-declared shape', () => {
  const declared = z.object(itineraryToolShape);

  it('accepts an empty legs array so it reaches the handler', () => {
    // The MCP server validates against this shape before the handler runs. If
    // it rejects, the model gets a raw Zod dump instead of a repair
    // instruction. It must not reject.
    expect(declared.safeParse({ trip: {}, legs: [], days: [] }).success).toBe(true);
  });

  it('accepts a payload missing keys entirely', () => {
    expect(declared.safeParse({}).success).toBe(true);
  });

  it('accepts garbage of the wrong type', () => {
    expect(declared.safeParse({ trip: 'nope', legs: 7, days: null }).success).toBe(true);
  });

  it('still shows the model the full contract', () => {
    const js = z.toJSONSchema(declared, { io: 'input', unrepresentable: 'any' }) as any;
    // Enums and item shapes survive; only the rejecting authority moved.
    expect(js.properties.legs.items.properties.climate_band.enum.length).toBeGreaterThan(5);
    expect(js.properties.days.items.properties.activity_type.minItems).toBe(1);
  });
});

// --- the rejection that started it -----------------------------------------

describe('an empty legs array', () => {
  it('is rejected by the handler with a compact, actionable message', () => {
    const store = storeWithAnswers();
    const r = writeItinerary(store, TRIP_ID, itinerary({ legs: [] }));

    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.error).toContain('write_itinerary: payload rejected');
    expect(r.error).toContain('legs');
    expect(r.error).toContain('call again');
    // The whole point: not ten kilobytes of serialised schema.
    expect(r.error.length).toBeLessThan(600);
    expect(r.error).not.toContain('"def"');
  });

  it('leaves the store untouched, so the next call can still succeed', () => {
    const store = storeWithAnswers();
    const before = store.keys().length;
    writeItinerary(store, TRIP_ID, itinerary({ legs: [] }));
    expect(store.keys().length).toBe(before);

    // The recovery the deadlocked run never got to make.
    const second = writeItinerary(store, TRIP_ID, itinerary());
    expect(second.ok).toBe(true);
  });
});

// --- the fork that made it unrecoverable -----------------------------------

describe('the trip_id', () => {
  it('is rejected when the payload disagrees with the run', () => {
    const store = storeWithAnswers();
    const r = writeItinerary(store, TRIP_ID, itinerary({ trip: trip({ trip_id: 'test-trip-v2' }) }));

    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.error).toContain('test-trip-v2');
    // Name the value to use, not just the problem.
    expect(r.error).toContain(`Set trip.trip_id to "${TRIP_ID}"`);
  });

  it('is not what the write-once message tells the model to change', () => {
    // The old message said "A change to the itinerary itself is a new trip. Use
    // a different trip_id." L1 cannot: the caller fixes the id, and the
    // elicitation records live under it. Following that advice is the deadlock.
    const store = storeWithAnswers();
    expect(writeItinerary(store, TRIP_ID, itinerary()).ok).toBe(true);

    const again = writeItinerary(store, TRIP_ID, itinerary());
    expect(again.ok).toBe(false);
    if (again.ok) return;
    expect(again.error).not.toMatch(/use a different trip_id/i);
    expect(again.error).toContain('Stop calling write_itinerary');
    expect(again.error).toContain('state/test-trip.json');
  });
});

// --- the elicitation loop ---------------------------------------------------

describe('the required elicitations', () => {
  it('name the question_ids to ask when they were never asked', () => {
    const store = new TripStore(TRIP_ID, 'state-test-never-written');
    const r = writeItinerary(store, TRIP_ID, itinerary());

    expect(r.ok).toBe(false);
    if (r.ok) return;
    for (const req of REQUIRED_ELICITATIONS) expect(r.error).toContain(`"${req.id}"`);
    expect(r.error).toContain('then call write_itinerary again');
  });

  it('tell the model to stop, not to ask again, when they were asked and deferred', () => {
    // ask_user never re-puts a recorded question, so "call ask_user, then call
    // write_itinerary again" is an instruction to loop forever.
    const store = new TripStore(TRIP_ID, 'state-test-never-written');
    for (const req of REQUIRED_ELICITATIONS) {
      store.put(
        questionKey(TRIP_ID, req.id),
        { question_id: req.id, asked: req.field, status: 'deferred' },
        'L1',
      );
    }
    const r = writeItinerary(store, TRIP_ID, itinerary());

    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.error).toContain('asked, not answered');
    expect(r.error).toContain('Stop calling write_itinerary');
    expect(r.error).not.toContain('call write_itinerary again');
  });

  it('cannot be deferred at the terminal, whatever the model marks them', async () => {
    const store = new TripStore(TRIP_ID, 'state-test-never-written');
    let sawDeferrable: boolean | undefined;

    await askUser(
      store,
      TRIP_ID,
      {
        question_id: 'bag-capacity',
        question: 'What is your bag capacity?',
        finding: 'The description does not say.',
        what_it_changes: 'Everything downstream of the capacity check.',
        deferrable: true,
      },
      async (q) => {
        sawDeferrable = q.deferrable;
        return '14 kg';
      },
    );

    expect(sawDeferrable).toBe(false);
  });

  it('leaves an ordinary question deferrable', async () => {
    const store = new TripStore(TRIP_ID, 'state-test-never-written');
    let sawDeferrable: boolean | undefined;

    await askUser(
      store,
      TRIP_ID,
      {
        question_id: 'ucpa-helmet-issued',
        question: 'Is a helmet issued with the hardware?',
        finding: 'The centre does not say.',
        what_it_changes: 'Whether a helmet is a gap.',
        deferrable: true,
      },
      async (q) => {
        sawDeferrable = q.deferrable;
        return null;
      },
    );

    expect(sawDeferrable).toBe(true);
  });
});
