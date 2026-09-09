/**
 * The longest laundry-free run, across leg boundaries.
 *
 * This is the first test in the project because it is the calculation the whole
 * quantity story rests on. Getting it wrong per-leg rather than per-trip is the
 * specific mistake worth guarding: the naive version resets at every leg
 * boundary and returns a comfortable seven, when the real answer spans three
 * legs and is three times that.
 */

import { describe, expect, it } from 'vitest';
import {
  effectiveLaundryAccess,
  laundryDaysFor,
  longestLaundryFreeRun,
  resolveLaundryFor,
} from '../src/l4/laundry.js';
import type { Day, Decision, Leg, ResearchFinding } from '../src/types.js';

// --- helpers ---------------------------------------------------------------

function addDays(iso: string, n: number): string {
  const d = new Date(iso + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

function leg(
  leg_id: string,
  start_date: string,
  duration_days: number,
  laundry_access: 'possible' | 'none' = 'possible',
): Leg {
  return {
    leg_id,
    trip_id: 't',
    location: leg_id,
    start_date,
    duration_days,
    role: 'r',
    accommodation: 'a',
    climate_band: 'cool_wet',
    laundry_access,
    carry_mode: 'base',
    equipment_provided_on_site: [],
    daily_load: 'none',
  };
}

function daysFor(legs: Leg[]): Day[] {
  return legs.flatMap((l) =>
    Array.from({ length: l.duration_days }, (_, i) => ({
      day_id: `${l.leg_id}-d${i + 1}`,
      leg_id: l.leg_id,
      date: addDays(l.start_date, i),
      activity_type: ['city' as const],
      elevation_band: 'lowland' as const,
      exposure: 'sheltered' as const,
    })),
  );
}

function resolution(leg_id: string, value: string, as_of: string): ResearchFinding {
  return {
    leg_id,
    day_id: null,
    topic: 'logistics',
    finding: `laundry is ${value}`,
    source: 'climatology',
    as_of,
    confidence: 0.8,
    provenance: 'test',
    resolves: { field: 'laundry_access', value: value as never },
  };
}

// --- the run itself --------------------------------------------------------

describe('longestLaundryFreeRun', () => {
  it('is zero when there are no days', () => {
    expect(longestLaundryFreeRun([]).days).toBe(0);
  });

  it('is zero when laundry is available every day', () => {
    const days = [
      { date: '2026-01-01', leg_id: 'a', hasLaundry: true },
      { date: '2026-01-02', leg_id: 'a', hasLaundry: true },
    ];
    expect(longestLaundryFreeRun(days).days).toBe(0);
  });

  it('is the whole trip when laundry is never available', () => {
    const legs = [leg('a', '2026-01-01', 3), leg('b', '2026-01-04', 4)];
    const run = longestLaundryFreeRun(laundryDaysFor(legs, daysFor(legs), new Map()));
    expect(run.days).toBe(7);
    expect(run.legs).toEqual(['a', 'b']);
  });

  it('CROSSES LEG BOUNDARIES rather than resetting at each one', () => {
    // Three legs of five days. Laundry on the middle leg only would reset a
    // per-leg calculation to five; the real answer is the five before plus the
    // five after, and the naive version never sees it.
    const days = [
      ...Array.from({ length: 5 }, (_, i) => ({ date: addDays('2026-01-01', i), leg_id: 'a', hasLaundry: false })),
      ...Array.from({ length: 5 }, (_, i) => ({ date: addDays('2026-01-06', i), leg_id: 'b', hasLaundry: false })),
      ...Array.from({ length: 5 }, (_, i) => ({ date: addDays('2026-01-11', i), leg_id: 'c', hasLaundry: false })),
    ];
    const run = longestLaundryFreeRun(days);
    expect(run.days).toBe(15);
    expect(run.legs).toEqual(['a', 'b', 'c']);
    expect(run.start).toBe('2026-01-01');
    expect(run.end).toBe('2026-01-15');
  });

  it('breaks the run on a day with laundry and starts a new one after it', () => {
    const days = [
      { date: '2026-01-01', leg_id: 'a', hasLaundry: false },
      { date: '2026-01-02', leg_id: 'a', hasLaundry: false },
      { date: '2026-01-03', leg_id: 'b', hasLaundry: true },
      { date: '2026-01-04', leg_id: 'b', hasLaundry: false },
      { date: '2026-01-05', leg_id: 'b', hasLaundry: false },
      { date: '2026-01-06', leg_id: 'c', hasLaundry: false },
    ];
    const run = longestLaundryFreeRun(days);
    expect(run.days).toBe(3);
    expect(run.start).toBe('2026-01-04');
    expect(run.legs).toEqual(['b', 'c']);
  });

  it('counts a run that ends on the last day of the trip', () => {
    const days = [
      { date: '2026-01-01', leg_id: 'a', hasLaundry: true },
      { date: '2026-01-02', leg_id: 'a', hasLaundry: false },
      { date: '2026-01-03', leg_id: 'a', hasLaundry: false },
    ];
    expect(longestLaundryFreeRun(days).days).toBe(2);
  });

  it('keeps the earlier run when two are the same length', () => {
    const days = [
      { date: '2026-01-01', leg_id: 'a', hasLaundry: false },
      { date: '2026-01-02', leg_id: 'a', hasLaundry: false },
      { date: '2026-01-03', leg_id: 'a', hasLaundry: true },
      { date: '2026-01-04', leg_id: 'a', hasLaundry: false },
      { date: '2026-01-05', leg_id: 'a', hasLaundry: false },
    ];
    expect(longestLaundryFreeRun(days).start).toBe('2026-01-01');
  });

  it('sorts by date rather than trusting input order', () => {
    const days = [
      { date: '2026-01-03', leg_id: 'a', hasLaundry: false },
      { date: '2026-01-01', leg_id: 'a', hasLaundry: false },
      { date: '2026-01-02', leg_id: 'a', hasLaundry: false },
    ];
    const run = longestLaundryFreeRun(days);
    expect(run.start).toBe('2026-01-01');
    expect(run.days).toBe(3);
  });
});

// --- what counts as having laundry -----------------------------------------

describe('effectiveLaundryAccess', () => {
  it('treats possible as none until research resolves it', () => {
    expect(effectiveLaundryAccess(leg('a', '2026-01-01', 3, 'possible'), [])).toBe('none');
  });

  it('uses a research resolution when there is one', () => {
    const found = effectiveLaundryAccess(leg('a', '2026-01-01', 3, 'possible'), [
      resolution('a', 'frequent', '2026-09-01'),
    ]);
    expect(found).toBe('frequent');
  });

  it('takes the most recent resolution, since research is append-only', () => {
    const found = effectiveLaundryAccess(leg('a', '2026-01-01', 3, 'possible'), [
      resolution('a', 'frequent', '2026-09-01'),
      resolution('a', 'none', '2026-10-01'),
    ]);
    expect(found).toBe('none');
  });

  it('takes the most conservative when two resolutions share the latest date', () => {
    // The first real L2 run did exactly this: "occasional" and "possible" for
    // the same leg on the same day. Before the tiebreak, array order decided a
    // quantity.
    const r = resolveLaundryFor(leg('a', '2026-01-01', 3, 'possible'), [
      resolution('a', 'occasional', '2026-09-09'),
      resolution('a', 'possible', '2026-09-09'),
    ]);
    expect(r.value).toBe('possible');
    expect(r.conflictsWith).toEqual(['occasional']);
  });

  it('does not treat a conservative tiebreak as agreement', () => {
    const r = resolveLaundryFor(leg('a', '2026-01-01', 3, 'possible'), [
      resolution('a', 'frequent', '2026-09-09'),
      resolution('a', 'occasional', '2026-09-09'),
    ]);
    expect(r.value).toBe('occasional');
    expect(r.conflictsWith).toEqual(['frequent']);
  });

  it('prefers a later date over a conservative earlier one', () => {
    // Recency beats conservatism across dates. The tiebreak is only for a tie.
    const r = resolveLaundryFor(leg('a', '2026-01-01', 3, 'possible'), [
      resolution('a', 'none', '2026-09-01'),
      resolution('a', 'frequent', '2026-10-01'),
    ]);
    expect(r.value).toBe('frequent');
    expect(r.conflictsWith).toEqual([]);
  });

  it('reports no conflict when both resolutions agree', () => {
    const r = resolveLaundryFor(leg('a', '2026-01-01', 3, 'possible'), [
      resolution('a', 'frequent', '2026-09-09'),
      resolution('a', 'frequent', '2026-09-09'),
    ]);
    expect(r.conflictsWith).toEqual([]);
  });

  it('ignores a resolution for a different leg', () => {
    expect(
      effectiveLaundryAccess(leg('a', '2026-01-01', 3, 'possible'), [
        resolution('b', 'frequent', '2026-09-01'),
      ]),
    ).toBe('none');
  });
});

describe('laundryDaysFor', () => {
  it('marks occasional as breaking a run, the same as frequent', () => {
    // Rationed or paid is still access. It resets the count either way, which
    // is the only thing the run calculation cares about.
    const legs = [leg('a', '2026-01-01', 2), leg('b', '2026-01-03', 2)];
    const resolved = new Map([['b', 'occasional' as const]]);
    const marked = laundryDaysFor(legs, daysFor(legs), resolved);
    expect(marked.filter((d) => d.hasLaundry).map((d) => d.date)).toEqual([
      '2026-01-03',
      '2026-01-04',
    ]);
  });
});

// --- the France fixture ----------------------------------------------------

describe('the France fixture', () => {
  // Leg boundaries as real L1 extracts them: Chamonix gives up its Saturday to
  // the Val Thorens leg, which is where the traveller actually sleeps.
  const franceLegs = [
    leg('chamonix', '2026-11-22', 6),
    leg('val-thorens', '2026-11-28', 7),
    leg('tignes', '2026-12-05', 7),
    leg('annecy-course', '2026-12-12', 8),
    leg('annecy-christmas', '2026-12-20', 7),
    leg('ucpa-new-year', '2026-12-27', 7),
  ];
  const franceDays = daysFor(franceLegs);

  it('covers 42 days', () => {
    expect(franceDays).toHaveLength(42);
  });

  it('is one 42-day run before research resolves anything', () => {
    // Every leg is `possible`, and `possible` sizes as `none`. This is what the
    // trip text alone supports, and it is why quantities cannot be derived
    // before L2.1 runs.
    const run = longestLaundryFreeRun(laundryDaysFor(franceLegs, franceDays, new Map()));
    expect(run.days).toBe(42);
    expect(run.legs).toHaveLength(6);
  });

  it('is a 20-day run across three legs once Annecy is confirmed', () => {
    // The case CLAUDE.md points at. With a machine confirmed for both Annecy
    // weeks and nothing else resolved, the longest stretch runs from the first
    // day of the trip to the day before Annecy: 6 + 7 + 7.
    const resolved = new Map([
      ['annecy-course', 'frequent' as const],
      ['annecy-christmas', 'frequent' as const],
    ]);
    const run = longestLaundryFreeRun(laundryDaysFor(franceLegs, franceDays, resolved));
    expect(run.days).toBe(20);
    expect(run.start).toBe('2026-11-22');
    expect(run.end).toBe('2026-12-11');
    expect(run.legs).toEqual(['chamonix', 'val-thorens', 'tignes']);
  });

  it('crosses four legs when the run is bounded at both ends', () => {
    // Confirming laundry at the first and last bases moves the run off both
    // ends of the trip, leaving four consecutive legs with none. A per-leg
    // calculation would report the longest of them -- eight -- and be wrong by
    // twenty-one days.
    const resolved = new Map([
      ['chamonix', 'occasional' as const],
      ['ucpa-new-year', 'frequent' as const],
    ]);
    const run = longestLaundryFreeRun(laundryDaysFor(franceLegs, franceDays, resolved));
    expect(run.legs).toEqual(['val-thorens', 'tignes', 'annecy-course', 'annecy-christmas']);
    expect(run.days).toBe(29);
    expect(run.start).toBe('2026-11-28');
    expect(run.end).toBe('2026-12-26');
  });
});

// --- decisions outrank research --------------------------------------------

describe('a decision replaying into the arithmetic', () => {
  const decision = (leg_id: string, value: string) => ({
    decision_id: `d-${leg_id}`,
    subject: 'laundry',
    choice: `confirmed ${value}`,
    reasoning: 'traveller phoned the accommodation',
    decided_at: '2026-09-09T00:00:00Z',
    resolves: {
      target: 'leg_field' as const,
      field: 'laundry_access' as const,
      leg_id,
      value: value as never,
    },
  });

  it('beats research, whatever the research as_of', () => {
    // The traveller phoned the place. That outranks an inference from a booking
    // page dated later.
    const r = resolveLaundryFor(
      leg('a', '2026-01-01', 3, 'possible'),
      [resolution('a', 'none', '2026-12-01')],
      [decision('a', 'frequent')],
    );
    expect(r.value).toBe('frequent');
    expect(r.source).toBe('decision');
  });

  it('beats the leg default when there is no research at all', () => {
    const r = resolveLaundryFor(leg('a', '2026-01-01', 3, 'possible'), [], [decision('a', 'frequent')]);
    expect(r.value).toBe('frequent');
  });

  it('ignores a decision about a different leg', () => {
    const r = resolveLaundryFor(leg('a', '2026-01-01', 3, 'possible'), [], [decision('b', 'frequent')]);
    expect(r.value).toBe('none');
    expect(r.source).toBe('leg');
  });

  it('takes the conservative value when two decisions disagree', () => {
    const r = resolveLaundryFor(
      leg('a', '2026-01-01', 3, 'possible'),
      [],
      [decision('a', 'frequent'), decision('a', 'occasional')],
    );
    expect(r.value).toBe('occasional');
    expect(r.conflictsWith).toEqual(['frequent']);
  });

  it('still reads a decision written before target existed', () => {
    // Decisions are human-authored and survive everything. A schema change that
    // silently drops one is the data loss the write-once rules exist to prevent.
    const legacy = {
      decision_id: 'legacy',
      subject: 'laundry',
      choice: 'confirmed frequent',
      reasoning: 'recorded before the union existed',
      decided_at: '2026-09-09T00:00:00Z',
      resolves: { field: 'laundry_access', leg_id: 'a', value: 'frequent' },
    } as unknown as Decision;
    const r = resolveLaundryFor(leg('a', '2026-01-01', 3, 'possible'), [], [legacy]);
    expect(r.value).toBe('frequent');
    expect(r.source).toBe('decision');
  });

  it('ignores a decision aimed at a different target', () => {
    const other = {
      decision_id: 'rent-it',
      subject: 'shell',
      choice: 'rent',
      reasoning: 'used once',
      decided_at: '2026-09-09T00:00:00Z',
      resolves: {
        target: 'gap_disposition' as const,
        capability_needed: 'waterproof_shell' as const,
        recommendation: 'rent' as const,
      },
    };
    expect(resolveLaundryFor(leg('a', '2026-01-01', 3, 'possible'), [], [other]).value).toBe('none');
  });

  it('is inert when the decision carries no resolves block', () => {
    // The bug this exists for: L5 recorded a confirmed washer/dryer as prose
    // only, and the arithmetic never saw it.
    const prose = { ...decision('a', 'frequent'), resolves: undefined };
    const r = resolveLaundryFor(leg('a', '2026-01-01', 3, 'possible'), [], [prose]);
    expect(r.value).toBe('none');
  });
});
