/**
 * Quantities and dispositions. Both are arithmetic and rule application, so
 * both are testable without a model -- which is the point of keeping L4 free of
 * one.
 */

import { describe, expect, it } from 'vitest';
import { BUFFER, SLOT_SIZING, quantityFor } from '../src/l4/sizing.js';
import { demandFrom, disposition, joinWardrobe, requirementsFrom } from '../src/l4/match.js';
import type { SlotDemand } from '../src/l4/match.js';
import { EQUIPMENT_SLOTS } from '../src/types.js';
import type { Item, Leg, ProfileEntry } from '../src/types.js';

const run = { days: 20, start: '2026-11-22', end: '2026-12-11', legs: ['a', 'b', 'c'] };

function leg(leg_id: string, start_date: string, duration_days: number): Leg {
  return {
    leg_id, trip_id: 't', location: leg_id, start_date, duration_days, role: 'r',
    accommodation: 'a', climate_band: 'cool_wet', laundry_access: 'possible',
    carry_mode: 'base', equipment_provided_on_site: [], daily_load: 'none',
  };
}

function demand(over: Partial<SlotDemand> = {}): SlotDemand {
  return {
    slot: 'underwear', totalDays: 20, daysInRun: 20, legs: ['a'],
    necessity: 'required', rationale: 'r', confidence: 0.8, ...over,
  };
}

describe('the sizing table', () => {
  it('covers every slot in the vocabulary', () => {
    // A slot with no sizing entry would throw at quantity time, on a real trip.
    const missing = EQUIPMENT_SLOTS.filter((s) => !(s in SLOT_SIZING));
    expect(missing).toEqual([]);
  });

  it('gives every laundry-cycle slot a wear count', () => {
    const bad = EQUIPMENT_SLOTS.filter(
      (s) => SLOT_SIZING[s].sizing === 'laundry-cycle' && !SLOT_SIZING[s].wears_between_washes,
    );
    expect(bad).toEqual([]);
  });
});

describe('quantityFor', () => {
  it('sizes one-per-trip slots at one however long the run', () => {
    expect(quantityFor('waterproof_shell', 42)).toBe(1);
    expect(quantityFor('laptop', 1)).toBe(1);
  });

  it('sizes next-to-skin items at one per day of the run, plus a buffer', () => {
    expect(quantityFor('underwear', 5)).toBe(5 + BUFFER);
  });

  it('divides by wears between washes and rounds up', () => {
    // everyday_top gets two wears: seven days needs four, plus the spare.
    expect(quantityFor('everyday_top', 7)).toBe(Math.ceil(7 / 2) + BUFFER);
  });

  it('is zero when the slot is never needed inside the run', () => {
    expect(quantityFor('underwear', 0)).toBe(0);
  });

  it('sizes from days needed in the run, not from trip length', () => {
    // The rule that matters. A 42-day trip whose dry run is 20 days, with the
    // garment needed on only 4 of those days, needs sizing for 4.
    expect(quantityFor('presentable_outfit_full', 4)).toBeLessThan(quantityFor('underwear', 20));
  });
});

describe('demandFrom', () => {
  const dayToLeg = new Map([['d1', 'a'], ['d2', 'a'], ['d3', 'b']]);
  const dayToDate = new Map([['d1', '2026-11-22'], ['d2', '2026-11-23'], ['d3', '2026-12-30']]);

  const entry = (day_id: string, over: Partial<ProfileEntry> = {}): ProfileEntry => ({
    day_id, capability_needed: 'underwear', necessity: 'required',
    rationale: 'r', confidence: 0.8, ...over,
  });

  it('counts only the days that fall inside the dry run', () => {
    // d3 is outside the run window, so it raises totalDays but not daysInRun.
    const [d] = demandFrom([entry('d1'), entry('d2'), entry('d3')], dayToLeg, dayToDate, run);
    expect(d.totalDays).toBe(3);
    expect(d.daysInRun).toBe(2);
  });

  it('keeps the most demanding necessity across days', () => {
    const [d] = demandFrom(
      [entry('d1', { necessity: 'optional' }), entry('d2', { necessity: 'required' })],
      dayToLeg, dayToDate, run,
    );
    expect(d.necessity).toBe('required');
  });

  it('takes the lowest confidence across days', () => {
    const [d] = demandFrom(
      [entry('d1', { confidence: 0.9 }), entry('d2', { confidence: 0.3 })],
      dayToLeg, dayToDate, run,
    );
    expect(d.confidence).toBe(0.3);
  });

  it('collects the legs a slot is needed on, without duplicates', () => {
    const [d] = demandFrom([entry('d1'), entry('d2'), entry('d3')], dayToLeg, dayToDate, run);
    expect(d.legs).toEqual(['a', 'b']);
  });
});

describe('disposition', () => {
  const legs = [leg('a', '2026-11-22', 6), leg('b', '2026-11-28', 7)];

  it('sends a not-replaceable item to buy_before whatever the cost', () => {
    const g = disposition('t', demand({ slot: 'prescription_medication' }), 1, undefined, legs, 1);
    expect(g.recommendation).toBe('buy_before');
  });

  it('prefers rent over buy for a single-leg need that rents easily', () => {
    const g = disposition('t', demand({ slot: 'skis', legs: ['b'] }), 1, undefined, legs, 1);
    expect(g.recommendation).toBe('rent');
  });

  it('does not rent when the same capability is needed on more than one leg', () => {
    const g = disposition('t', demand({ slot: 'skis', legs: ['a', 'b'] }), 1, undefined, legs, 1);
    expect(g.recommendation).not.toBe('rent');
  });

  it('defaults an easily replaceable item to buy_en_route', () => {
    const g = disposition('t', demand({ slot: 'power_adapter', legs: ['a', 'b'] }), 1, undefined, legs, 1);
    expect(g.recommendation).toBe('buy_en_route');
    expect(g.sourcing_window).toBeDefined();
  });

  it('reads the owned item record in preference to the slot default', () => {
    const owned: Item = {
      item_id: 'x', name: 'X', category: 'gear', weight_grams: 100, criticality: 'B',
      quantity_owned: 1, replaceable_locally: 'no', rentable_locally: 'easy', satisfies: ['sunglasses'],
    };
    // The slot default would allow rent; the item says it cannot be replaced,
    // and that rule outranks everything.
    const g = disposition('t', demand({ slot: 'sunglasses', legs: ['a'] }), 1, owned, legs, 1);
    expect(g.recommendation).toBe('buy_before');
  });
});

describe('joinWardrobe', () => {
  const legs = [leg('a', '2026-11-22', 6)];

  const item = (over: Partial<Item>): Item => ({
    item_id: 'i', name: 'I', category: 'tops', weight_grams: 100, criticality: 'B',
    quantity_owned: 1, replaceable_locally: 'easy', rentable_locally: 'no', satisfies: [], ...over,
  });

  it('does not spend the same garment twice on two slots', () => {
    // One button-down cannot be both the video-call top and the smart-casual
    // layer on the same day. Without this the plan looks complete and is short.
    const shirt = item({ item_id: 'shirt', quantity_owned: 1, satisfies: ['presentable_top_video_call', 'smart_casual_layer'] });
    const d = [
      demand({ slot: 'presentable_top_video_call', daysInRun: 3, legs: ['a'] }),
      demand({ slot: 'smart_casual_layer', daysInRun: 8, legs: ['a'] }),
    ];
    const reqs = requirementsFrom('t', d, run);
    const join = joinWardrobe('t', d, reqs, [shirt], legs);
    const assignedTotal = join.matches.reduce((n, m) => n + 1, 0);
    expect(assignedTotal).toBeLessThanOrEqual(1);
    expect(join.gaps.length).toBeGreaterThan(0);
  });

  it('records a gap for the shortfall rather than the whole requirement', () => {
    const socks = item({ item_id: 'socks', quantity_owned: 2, satisfies: ['underwear'] });
    const d = [demand({ slot: 'underwear', daysInRun: 5, legs: ['a'] })];
    const reqs = requirementsFrom('t', d, run);
    const join = joinWardrobe('t', d, reqs, [socks], legs);
    expect(reqs[0].qty_required).toBe(6);
    expect(join.gaps[0].reasoning).toContain('4 of 6');
  });

  it('escalates a required slot that is short', () => {
    const d = [demand({ slot: 'waterproof_shell', daysInRun: 3, necessity: 'required', legs: ['a'] })];
    const join = joinWardrobe('t', d, requirementsFrom('t', d, run), [], legs);
    expect(join.escalations.length).toBe(1);
  });

  it('generates no gap at all when nothing is required', () => {
    const join = joinWardrobe('t', [], [], [], legs);
    expect(join.gaps).toEqual([]);
  });
});
