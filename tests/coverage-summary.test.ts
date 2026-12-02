/**
 * The coverage summary and the grid come from one function, so they must
 * agree cell for cell. Display labels are for people; the vocabulary is not
 * touched.
 */

import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  computeCoverage, displayLabel, groupMissing, missingSentence, summarizeCoverage, type Coverage, type MissingItem,
} from '../src/data/coverage.js';
import { openTrip } from '../src/data/trips.js';
import { getCoverage } from '../src/mcp/tools-trip.js';
import { REPO_ROOT } from '../src/mcp/context.js';
import { EQUIPMENT_SLOTS, SLOT_DEFS, type EquipmentSlot } from '../src/types.js';

const cov = computeCoverage(openTrip('trip-learn-french-and-ski'));
const summary = summarizeCoverage(cov);

describe('what the trip is missing', () => {
  it('lists exactly the slots that have a gap cell or are matched but short', () => {
    const expected = new Set(cov.cells
      .filter((c) => c.status === 'gap' || (c.status === 'matched' && (c.shortfall ?? 0) > 0))
      .map((c) => c.slot));
    expect(new Set(summary.map((m) => m.slot))).toEqual(expected);
  });

  it('counts each gap\'s days from the grid\'s own cells, and splits them by leg', () => {
    for (const m of summary.filter((x) => x.kind === 'gap')) {
      const cells = cov.cells.filter((c) => c.slot === m.slot && c.status === 'gap');
      expect(m.days).toBe(cells.length);
      expect(m.legs.reduce((n, l) => n + l.days, 0)).toBe(m.days);
    }
  });

  it('puts gaps before shortfalls, most days first', () => {
    const kinds = summary.map((m) => m.kind);
    expect(kinds.indexOf('short')).toBeGreaterThan(kinds.lastIndexOf('gap'));
    const gapDays = summary.filter((m) => m.kind === 'gap').map((m) => m.days);
    expect(gapDays).toEqual([...gapDays].sort((a, b) => b - a));
  });

  it('is what get_coverage returns as missing_summary', () => {
    const tool = getCoverage({ stateDir: join(REPO_ROOT, 'state'), warehouseFile: '', sqlDir: '' }, { tripId: 'trip-learn-french-and-ski' });
    expect('missing_summary' in tool && tool.missing_summary).toEqual(summary);
  });
});

describe('the headline numbers, from the stored plan', () => {
  const day = (slot: string) => summary.find((m) => m.slot === slot);

  it('counts the ski-leg gaps from the grid: gloves 20, goggles 17, warm socks 25', () => {
    expect(day('insulated_waterproof_gloves')).toMatchObject({ kind: 'gap', days: 20 });
    expect(day('snow_eye_protection')).toMatchObject({ kind: 'gap', display: 'ski goggles', days: 17 });
    expect(day('warm_socks')).toMatchObject({ kind: 'gap', days: 25 });
    expect(day('snow_eye_protection')!.legs.map((l) => [l.label, l.days])).toEqual([
      ['UCPA Val Thorens', 6], ['UCPA Tignes Val Claret', 6], ['UCPA Chamonix', 5],
    ]);
  });

  it('groups gaps by the legs they fall on and says so in one sentence per group', () => {
    const groups = groupMissing(summary, cov);
    const ski = groups.find((g) => g.items.some((i) => i.slot === 'snow_eye_protection'))!;
    expect(missingSentence(ski)).toBe(
      'Missing on UCPA Val Thorens, UCPA Tignes Val Claret and UCPA Chamonix: insulated waterproof gloves (20 days), ski goggles (17 days).',
    );
    const whole = groups.find((g) => g.whole_trip)!;
    expect(missingSentence(whole)).toBe('Missing across the whole trip: plug adapter (25 days), warm socks (25 days).');
    // Every gap appears in exactly one group, with the same day count.
    const grouped = groups.flatMap((g) => g.items);
    const gaps = summary.filter((m) => m.kind === 'gap');
    expect(grouped.map((i) => [i.slot, i.days]).sort()).toEqual(gaps.map((m) => [m.slot, m.days]).sort());
  });

  it('separates leg names with semicolons when a name has its own comma', () => {
    const work = groupMissing(summary, cov).find((g) => g.items.some((i) => i.slot === 'desk_workspace'))!;
    expect(missingSentence(work)).toBe(
      'Missing on Chamonix; Annecy, 12-18 Dec and Annecy, 19-26 Dec: desk to work at (11 days), wifi good enough for video calls (11 days).',
    );
  });
});

describe('groupMissing on hand-built coverage', () => {
  const legs = [
    { leg_id: 'A', label: 'Alpha', first_date: '2026-01-01', last_date: '2026-01-02', days: 2 },
    { leg_id: 'B', label: 'Beta', first_date: '2026-01-03', last_date: '2026-01-03', days: 1 },
  ];
  const mk = (slot: EquipmentSlot, kind: 'gap' | 'short', byLeg: [string, number][]): MissingItem => ({
    slot, display: displayLabel(slot), kind, recommendation: null, sourcing_window: null, shortfall: 1, required: 2,
    legs: byLeg.map(([leg_id, days]) => ({ leg_id, label: legs.find((l) => l.leg_id === leg_id)!.label, days })),
    days: byLeg.reduce((n, [, d]) => n + d, 0),
  });
  const fake = { legs } as unknown as Coverage;

  it('leaves shortfalls out, marks whole-trip groups, and orders by most days', () => {
    const groups = groupMissing([
      mk('warm_hat', 'gap', [['A', 2]]),
      mk('sunglasses', 'gap', [['A', 2], ['B', 1]]),
      mk('underwear', 'short', [['A', 2], ['B', 1]]),
      mk('snow_eye_protection', 'gap', [['A', 1]]),
    ], fake);
    expect(groups.map(missingSentence)).toEqual([
      'Missing across the whole trip: sunglasses (3 days).',
      'Missing on Alpha: warm hat (2 days), ski goggles (1 day).',
    ]);
  });
});

describe('labels', () => {
  it('shows a plain display name, and keeps the vocabulary name and functional label beside it', () => {
    for (const s of cov.slots) {
      expect((EQUIPMENT_SLOTS as readonly string[]).includes(s.slot)).toBe(true);
      expect(s.display).toBe(displayLabel(s.slot));
      expect(s.label).toBe(SLOT_DEFS[s.slot].label);
    }
    expect(displayLabel('snow_eye_protection')).toBe('ski goggles');
    expect(SLOT_DEFS.snow_eye_protection.label).toBe('eye protection rated for snow glare');
  });

  it('gives every slot in the vocabulary a distinct display name', () => {
    const names = EQUIPMENT_SLOTS.map((s) => displayLabel(s));
    expect(new Set(names).size).toBe(names.length);
  });

  it('gives every leg a distinct header, adding dates where two share a place', () => {
    const labels = cov.legs.map((l) => l.label);
    expect(new Set(labels).size).toBe(labels.length);
    expect(labels).toContain('Annecy, 12-18 Dec');
    expect(labels).toContain('Annecy, 19-26 Dec');
    expect(cov.legs.reduce((n, l) => n + l.days, 0)).toBe(cov.days.length);
  });
});
