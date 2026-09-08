/**
 * L1 — trip text to legs and days.
 *
 * STUB. Returns a hardcoded itinerary for the France fixture. No model call.
 * The real version is a single constrained call with a JSON schema plus an
 * elicitation turn; this exists so everything downstream has the right shape to
 * run against. See src/prompts/l1-extract.md for what the real one is told.
 */

import type { ActivityType, Day, ElevationBand, Exposure, Itinerary, Leg, StageResult } from '../types.js';
import { recordQuestion, writeItinerary } from '../tools/handlers.js';
import type { TripStore } from '../store/store.js';

export const TRIP_ID = 'france-2026';

function addDays(iso: string, n: number): string {
  const d = new Date(iso + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

function dayOfWeek(iso: string): number {
  return new Date(iso + 'T00:00:00Z').getUTCDay(); // 0 Sun .. 6 Sat
}

interface LegPlan {
  leg: Omit<Leg, 'trip_id'>;
  elevation_band: ElevationBand;
  exposure: Exposure;
  /** Hardcoded, not inferred. The real L1 derives this from the trip text. */
  activities: (date: string, index: number, last: number) => ActivityType[];
  noteFor?: (date: string, index: number, last: number) => string | undefined;
}

const WEEKEND = (d: string) => dayOfWeek(d) === 0 || dayOfWeek(d) === 6;

// These strings are matched against the capability names L3 generates, so they
// must use the same vocabulary. 'boots' would not net out 'ski boots', and the
// miss is silent: the capability simply survives into the gap list.
const UCPA_SUPPLIED = ['skis', 'ski boots', 'poles', 'lift pass', 'meals'];

const LEG_PLANS: LegPlan[] = [
  {
    leg: {
      leg_id: 'chamonix',
      location: 'Chamonix, France',
      start_date: '2026-11-22',
      duration_days: 7,
      role: 'French course, mornings only, plus full remote work week',
      accommodation: 'self-catered, unconfirmed laundry',
      climate_band: 'alpine_winter_low',
      laundry_access: 'possible',
      carry_mode: 'base',
      equipment_provided_on_site: [],
      daily_load: 'laptop_daily',
    },
    elevation_band: 'montane',
    exposure: 'mixed',
    activities: (date, i, last) => {
      if (i === 0) return ['transit', 'city'];
      if (i === last) return ['transit', 'city'];
      if (WEEKEND(date)) return ['city', 'social_evening'];
      return ['study', 'professional_remote', 'city'];
    },
    noteFor: (_d, i, last) =>
      i === last
        ? 'Departs for Val Thorens this evening on the arrivee-la-veille option. Whether this day belongs to Chamonix or to the UCPA leg is unresolved in the source text.'
        : undefined,
  },
  {
    leg: {
      leg_id: 'val-thorens',
      location: 'Val Thorens, France (UCPA, 2300m)',
      start_date: '2026-11-29',
      duration_days: 7,
      role: 'UCPA beginner formula, Apprendre le ski en 7 jours',
      accommodation: 'UCPA dormitory, room does not lock',
      climate_band: 'alpine_winter_high',
      laundry_access: 'possible',
      carry_mode: 'base',
      equipment_provided_on_site: UCPA_SUPPLIED,
      daily_load: 'none',
    },
    elevation_band: 'alpine',
    exposure: 'exposed',
    activities: (_date, i, last) => {
      if (i === 0) return ['transit', 'ski_resort_day_beginner'];
      if (i === last) return ['transit'];
      return ['ski_resort_day_beginner'];
    },
    noteFor: (_d, i) =>
      i === 0 ? 'Mandatory discovery session on the afternoon of arrival.' : undefined,
  },
  {
    leg: {
      leg_id: 'tignes',
      location: 'Tignes Val Claret, France (UCPA, 2100m)',
      start_date: '2026-12-06',
      duration_days: 7,
      role: 'UCPA standard Ski Pack at initie level',
      accommodation: 'UCPA dormitory, room does not lock',
      climate_band: 'alpine_winter_high',
      laundry_access: 'possible',
      carry_mode: 'base',
      equipment_provided_on_site: UCPA_SUPPLIED,
      daily_load: 'none',
    },
    elevation_band: 'alpine',
    exposure: 'exposed',
    activities: (_date, i, last) => {
      if (i === 0) return ['transit', 'ski_resort_day'];
      if (i === last) return ['transit'];
      return ['ski_resort_day'];
    },
  },
  {
    leg: {
      leg_id: 'annecy-course',
      location: 'Annecy, France (450m)',
      start_date: '2026-12-13',
      duration_days: 7,
      role: 'French course, mornings only, plus full remote work week',
      accommodation: 'apartment, machine expected but unconfirmed',
      climate_band: 'cool_wet',
      laundry_access: 'possible',
      carry_mode: 'base',
      equipment_provided_on_site: [],
      daily_load: 'laptop_daily',
    },
    elevation_band: 'lowland',
    exposure: 'sheltered',
    activities: (date, i) => {
      if (i === 0) return ['transit', 'city'];
      if (WEEKEND(date)) return ['city', 'social_evening'];
      return ['study', 'professional_remote', 'city'];
    },
  },
  {
    leg: {
      leg_id: 'annecy-christmas',
      location: 'Annecy, France (450m)',
      start_date: '2026-12-20',
      duration_days: 7,
      role: 'Remote work week, no classes, Christmas',
      accommodation: 'apartment, machine expected but unconfirmed',
      climate_band: 'cool_wet',
      laundry_access: 'possible',
      carry_mode: 'base',
      equipment_provided_on_site: [],
      daily_load: 'laptop_daily',
    },
    elevation_band: 'lowland',
    exposure: 'sheltered',
    activities: (date) => {
      if (date === '2026-12-24') return ['social_evening', 'city'];
      if (date === '2026-12-25') return ['professional', 'social_evening'];
      if (WEEKEND(date)) return ['city', 'social_evening'];
      return ['professional_remote', 'city'];
    },
    noteFor: (date) =>
      date === '2026-12-24' || date === '2026-12-25'
        ? 'Stated day off. Presentable for a family Christmas.'
        : undefined,
  },
  {
    leg: {
      leg_id: 'ucpa-newyear',
      location: 'UCPA centre, French Alps',
      start_date: '2026-12-27',
      duration_days: 7,
      role: 'UCPA ski week over New Year',
      accommodation: 'UCPA dormitory, room does not lock',
      climate_band: 'alpine_winter_high',
      laundry_access: 'possible',
      carry_mode: 'base',
      equipment_provided_on_site: UCPA_SUPPLIED,
      daily_load: 'none',
    },
    elevation_band: 'alpine',
    exposure: 'exposed',
    activities: (date, i, last) => {
      if (i === 0) return ['transit', 'ski_resort_day'];
      if (i === last) return ['transit'];
      if (date === '2026-12-31') return ['ski_resort_day', 'social_evening'];
      return ['ski_resort_day'];
    },
    noteFor: (_d, i, last) => (i === last ? 'Flies out of Geneva this day.' : undefined),
  },
];

function buildItinerary(tripId: string): Itinerary {
  const legs: Leg[] = LEG_PLANS.map((p) => ({ ...p.leg, trip_id: tripId }));
  const days: Day[] = [];

  for (const plan of LEG_PLANS) {
    const last = plan.leg.duration_days - 1;
    for (let i = 0; i <= last; i++) {
      const date = addDays(plan.leg.start_date, i);
      days.push({
        day_id: `${plan.leg.leg_id}-d${String(i + 1).padStart(2, '0')}`,
        leg_id: plan.leg.leg_id,
        date,
        activity_type: plan.activities(date, i, last),
        elevation_band: plan.elevation_band,
        exposure: plan.exposure,
        notes: plan.noteFor?.(date, i, last),
      });
    }
  }

  return {
    trip: {
      trip_id: tripId,
      name: 'Learn French and ski, France',
      start_date: '2026-11-22',
      duration_days: 42,
      party_size: 1,
      // Not in the source text. The real L1 elicits this; the stub records a
      // question instead of pretending the number came from the traveller.
      bag_capacity_grams: 12000,
      pattern: 'sequential_bases',
      laundry_preference: 'unstated',
      rental_openness: 'unstated',
      traveller: {
        nationality: 'Canadian',
        residence: 'Austin, Texas, United States',
        plug_standard_home: 'Type A/B, 120V',
        ski_level_at_departure: 'beginner, three days on snow',
        ski_level_target: 'comfortable on blue runs',
        french_level_at_departure: 'A2',
        french_level_target: 'B1',
      },
      work: {
        mode: 'remote',
        home_timezone: 'America/Chicago',
        trip_timezone: 'Europe/Paris',
        offset_hours: 7,
        required_hours_local: '16:00-24:00',
        work_legs: ['chamonix', 'annecy-course', 'annecy-christmas'],
        video_calls: true,
        days_off: ['2026-12-24', '2026-12-25'],
        hard_requirements: [
          'desk at the accommodation',
          'connectivity that holds a video call',
          'power adapter for Type C/E outlets',
          'presentable from the chest up',
        ],
      },
      entry: {
        regime: 'Schengen',
        allowance: '90 days in any 180',
        days_used_this_trip: 42,
        visa_required: false,
        passport_validity_required: 'three months beyond departure',
        authorisations: [
          {
            name: 'ETIAS',
            status: 'unconfirmed',
            note: 'Launches Q4 2026, around the departure date. May be required before flying.',
          },
          {
            name: 'EES biometric registration',
            status: 'live',
            note: 'Already in force at Schengen borders. Geneva arrival may be slow.',
          },
        ],
      },
      // No skills-rather-than-equipment capability on this trip: instruction is
      // supplied on every ski leg. The Mount Baker fixture is the one that flags.
      scopeFlags: [],
    },
    legs,
    days,
  };
}

export async function runL1(
  store: TripStore,
  tripText: string,
  tripId: string = TRIP_ID,
): Promise<StageResult<Itinerary>> {
  const itinerary = buildItinerary(tripId);

  const result = writeItinerary(store, itinerary);
  if (!result.ok) throw new Error(`L1 stub produced an itinerary its own tool rejected: ${result.error}`);

  // Things the source text does not answer. Recorded rather than assumed away.
  const questions = [
    {
      question_id: 'bag-capacity',
      question: 'What is the capacity of the bag you are taking, in litres or grams?',
      finding: 'The trip description says one bag but never says how big.',
      what_it_changes: 'Every weight decision, and whether the plan is over capacity at all.',
      deferrable: false,
    },
    {
      question_id: 'ucpa-helmet',
      question: 'Do the UCPA centres issue helmets, or do you need your own?',
      finding: 'UCPA issues skis, boots, poles and a lift pass. The description asks to confirm helmets separately.',
      what_it_changes: 'Whether a helmet is a requirement at all, or is netted out like the skis.',
      deferrable: true,
    },
    {
      question_id: 'veille-night',
      question: 'On the Saturday you travel to Val Thorens, do you sleep at the UCPA centre or in Chamonix?',
      finding: 'The arrivee-la-veille option puts you at the centre on Saturday evening, but the leg is recorded as starting Sunday.',
      what_it_changes: 'Which leg that day belongs to, and therefore what is packed and where laundry falls.',
      deferrable: true,
    },
  ];

  const keys = [...result.keysWritten];
  for (const q of questions) {
    const r = recordQuestion(store, tripId, q);
    if (r.ok) keys.push(...r.keysWritten);
  }

  void tripText; // the real L1 reads it; the stub records that it was handed one
  return { stage: 'L1', stubbed: true, keysWritten: keys, output: itinerary };
}
