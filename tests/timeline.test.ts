/**
 * The trip timeline's per-leg counts. They are a reading of the Readiness
 * object, so the test is that a leg counts exactly the items that name it.
 */

import { describe, expect, it } from 'vitest';
import type { Readiness } from '../src/data/readiness.js';
import { longDates, shortDates, timelineLegs } from '../app/trips/[tripId]/timeline.js';

const LEGS = [
  { leg_id: 'A', label: 'Chamonix', first_date: '2026-11-22', last_date: '2026-11-27', days: 6 },
  { leg_id: 'B', label: 'Tignes', first_date: '2026-11-28', last_date: '2026-12-04', days: 7 },
  { leg_id: 'C', label: 'Annecy', first_date: '2026-12-05', last_date: '2026-12-05', days: 1 },
];
const on = (...ids: string[]) => ({ legs: ids.map((leg_id) => ({ leg_id, label: leg_id, days: 1 })) });
const readiness = (over: Partial<Readiness>) =>
  ({ has_plan: true, buy: [], short: [], provided_on_site: [], ...over }) as unknown as Readiness;

describe('timelineLegs', () => {
  it('counts per leg and colours by the worst thing on it', () => {
    const legs = timelineLegs(LEGS, readiness({
      buy: [on('A', 'B'), on('A')] as never,
      short: [on('A'), on('B'), on('C')] as never,
      provided_on_site: [on('B')] as never,
    }));
    expect(legs.map((l) => [l.gaps, l.short, l.provided, l.tone])).toEqual([
      [2, 1, 0, 'gap'],
      [1, 1, 1, 'gap'],
      [0, 1, 0, 'short'],
    ]);
  });

  it('is matched only when there is a plan and nothing is missing', () => {
    expect(timelineLegs(LEGS, readiness({})).every((l) => l.tone === 'matched')).toBe(true);
    expect(timelineLegs(LEGS, readiness({ has_plan: false })).every((l) => l.tone === 'none')).toBe(true);
  });
});

describe('timeline dates', () => {
  it('reads ISO dates without shifting them', () => {
    expect(shortDates('2026-11-22', '2026-11-27')).toBe('22–27 Nov');
    expect(shortDates('2026-11-28', '2026-12-04')).toBe('28 Nov – 4 Dec');
    expect(shortDates('2026-12-05', '2026-12-05')).toBe('5 Dec');
    expect(longDates('2026-11-22', '2027-01-02')).toBe('22 Nov 2026 – 2 Jan 2027');
    expect(longDates('2026-09-12', '2026-09-14')).toBe('12 Sep – 14 Sep 2026');
  });
});
