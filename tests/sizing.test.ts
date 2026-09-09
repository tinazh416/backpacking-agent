/**
 * Quantities and dispositions. Both are arithmetic and rule application, so
 * both are testable without a model -- which is the point of keeping L4 free of
 * one.
 */

import { describe, expect, it } from 'vitest';
import { BUFFER, SLOT_SIZING, quantityFor } from '../src/l4/sizing.js';
import { demandFrom, disposition, joinWardrobe, requirementsFrom } from '../src/l4/match.js';
import { slotDryRun } from '../src/l4/laundry.js';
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
    slot: 'underwear', totalDays: 20, daysInRun: 20, dates: new Set<string>(), legs: ['a'],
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

describe('slotDryRun', () => {
  const day = (date: string, hasLaundry = false) => ({ date, leg_id: 'a', hasLaundry });

  it('counts only the days the slot is actually needed', () => {
    const days = ['01', '02', '03', '04'].map((d) => day(`2026-01-${d}`));
    expect(slotDryRun(new Set(['2026-01-01', '2026-01-03']), days)).toBe(2);
  });

  it('does not reset on a day with no laundry that the slot does not need', () => {
    // The dirty ones are still in the bag on the days between.
    const days = ['01', '02', '03'].map((d) => day(`2026-01-${d}`));
    expect(slotDryRun(new Set(['2026-01-01', '2026-01-03']), days)).toBe(2);
  });

  it('resets on a laundry day', () => {
    const days = [day('2026-01-01'), day('2026-01-02', true), day('2026-01-03')];
    expect(slotDryRun(new Set(['2026-01-01', '2026-01-03']), days)).toBe(1);
  });

  it('is never zero for a slot the trip needs at all', () => {
    // The regression. Sizing every slot off the trip-level dry run gave
    // everyday_socks a quantity of ZERO on the first full pipeline run: it was
    // needed on twenty days, none of which fell inside the window that happened
    // to be the longest dry stretch.
    const days = [
      day('2026-01-01', true),
      day('2026-01-02', true),
      day('2026-01-03'),
      day('2026-01-04'),
    ];
    const tripLevelWindow = new Set(['2026-01-01', '2026-01-02']);
    expect(slotDryRun(tripLevelWindow, days)).toBe(0); // needed only on laundry days
    expect(slotDryRun(new Set(['2026-01-03', '2026-01-04']), days)).toBe(2);
  });
});

describe('requirementsFrom', () => {
  it('gives one plus a spare when every day needing the slot also has laundry', () => {
    // The second half of the zero bug. Socks needed on twenty days that all
    // have a machine still means packing socks, not none. A count of zero for
    // something the trip asks for is never the right answer.
    const days = [
      { date: '2026-01-01', leg_id: 'a', hasLaundry: true },
      { date: '2026-01-02', leg_id: 'a', hasLaundry: true },
    ];
    const d = [
      demand({
        slot: 'everyday_socks',
        totalDays: 2,
        daysInRun: 0,
        dates: new Set(['2026-01-01', '2026-01-02']),
      }),
    ];
    const reqs = requirementsFrom('t', d, { days: 0, start: '', end: '', legs: [] }, days);
    expect(reqs[0].qty_required).toBe(2);
    expect(reqs[0].rationale).toContain('all of which have laundry');
  });

  it('never sizes a needed slot at zero because of where the trip run falls', () => {
    const days = [
      { date: '2026-01-01', leg_id: 'a', hasLaundry: true },
      { date: '2026-01-02', leg_id: 'a', hasLaundry: false },
      { date: '2026-01-03', leg_id: 'a', hasLaundry: false },
    ];
    const d = [demand({ slot: 'everyday_socks', daysInRun: 0, dates: new Set(['2026-01-02', '2026-01-03']) })];
    const reqs = requirementsFrom('t', d, { days: 0, start: '', end: '', legs: [] }, days);
    expect(reqs[0].qty_required).toBeGreaterThan(0);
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

// ---------------------------------------------------------------------------
// Decisions, by target. Each one outranks the rule L4 would otherwise apply.
// ---------------------------------------------------------------------------

import { assignmentOverrideFor, dispositionOverrideFor } from '../src/l4/decisions.js';
import type { Decision } from '../src/types.js';

function decision(resolves: Decision['resolves'], id = 'd1'): Decision {
  return {
    decision_id: id,
    subject: 's',
    choice: 'c',
    reasoning: 'the traveller said so',
    decided_at: '2026-09-09T00:00:00Z',
    resolves,
  };
}

describe('gap_disposition decisions', () => {
  const legs = [leg('a', '2026-11-22', 6), leg('b', '2026-11-28', 7)];

  const rentTheShell = decision({
    target: 'gap_disposition',
    capability_needed: 'waterproof_shell',
    recommendation: 'rent',
    sourcing_window: 'b',
  });

  it('is found for the slot it names and no other', () => {
    expect(dispositionOverrideFor([rentTheShell], 'waterproof_shell')?.recommendation).toBe('rent');
    expect(dispositionOverrideFor([rentTheShell], 'insulating_midlayer')).toBeUndefined();
  });

  it('OVERRIDES the rules, including no-substitute sourcing', () => {
    // prescription_medication is replaceable_locally "no", which the rules send
    // to buy_before unconditionally. A traveller who says otherwise about their
    // own kit knows something the table does not.
    const d = demand({ slot: 'prescription_medication', legs: ['a'] });
    const withRule = disposition('t', d, 1, undefined, legs, 1);
    expect(withRule.recommendation).toBe('buy_before');

    const overridden = disposition('t', d, 1, undefined, legs, 1, [
      decision({
        target: 'gap_disposition',
        capability_needed: 'prescription_medication',
        recommendation: 'accept_risk',
      }),
    ]);
    expect(overridden.recommendation).toBe('accept_risk');
    expect(overridden.reasoning).toContain('Decided by the traveller');
  });

  it('carries the sourcing window the traveller chose', () => {
    const g = disposition('t', demand({ slot: 'waterproof_shell', legs: ['a', 'b'] }), 1, undefined, legs, 1, [
      rentTheShell,
    ]);
    expect(g.recommendation).toBe('rent');
    expect(g.sourcing_window).toBe('b');
  });

  it('keeps the shortfall arithmetic even when the disposition is overridden', () => {
    const g = disposition('t', demand({ slot: 'waterproof_shell' }), 3, undefined, legs, 7, [rentTheShell]);
    expect(g.shortfall).toBe(3);
    expect(g.required).toBe(7);
  });

  it('takes the later decision when the traveller changes their mind', () => {
    const later = decision(
      { target: 'gap_disposition', capability_needed: 'waterproof_shell', recommendation: 'buy_before' },
      'd2',
    );
    expect(dispositionOverrideFor([rentTheShell, later], 'waterproof_shell')?.recommendation).toBe(
      'buy_before',
    );
  });
});

describe('slot_assignment decisions', () => {
  const legs = [leg('a', '2026-11-22', 6)];
  const item = (over: Partial<Item>): Item => ({
    item_id: 'i', name: 'I', category: 'tops', weight_grams: 100, criticality: 'B',
    quantity_owned: 1, replaceable_locally: 'easy', rentable_locally: 'no', satisfies: [], ...over,
  });

  const puffy = item({ item_id: 'puffy', quantity_owned: 1, satisfies: ['insulating_midlayer'] });
  const fleece = item({ item_id: 'fleece', quantity_owned: 1, satisfies: ['insulating_midlayer'] });

  it('forces the item the traveller named over the better-scoring one', () => {
    const d = [demand({ slot: 'insulating_midlayer', daysInRun: 1, legs: ['a'] })];
    const reqs = requirementsFrom('t', d, run);
    const join = joinWardrobe('t', d, reqs, [puffy, fleece], legs, [
      decision({ target: 'slot_assignment', capability_needed: 'insulating_midlayer', item_id: 'fleece' }),
    ]);
    expect(join.matches.map((m) => m.item_id)).toEqual(['fleece']);
  });

  it('leaves the slot unfilled when the traveller says none of them', () => {
    const d = [demand({ slot: 'insulating_midlayer', daysInRun: 1, legs: ['a'] })];
    const reqs = requirementsFrom('t', d, run);
    const join = joinWardrobe('t', d, reqs, [puffy, fleece], legs, [
      decision({ target: 'slot_assignment', capability_needed: 'insulating_midlayer', item_id: null }),
    ]);
    expect(join.matches).toEqual([]);
    expect(join.gaps[0].recommendation).toBe('accept_risk');
    expect(join.gaps[0].reasoning).toContain('stays unfilled');
  });

  it('matches normally for slots no decision names', () => {
    const d = [demand({ slot: 'insulating_midlayer', daysInRun: 1, legs: ['a'] })];
    const join = joinWardrobe('t', d, requirementsFrom('t', d, run), [puffy, fleece], legs, [
      decision({ target: 'slot_assignment', capability_needed: 'waterproof_shell', item_id: null }),
    ]);
    expect(join.matches.length).toBe(1);
  });

  it('is found only for its own slot', () => {
    const dec = decision({ target: 'slot_assignment', capability_needed: 'daypack', item_id: null });
    expect(assignmentOverrideFor([dec], 'daypack')?.item_id).toBeNull();
    expect(assignmentOverrideFor([dec], 'main_bag')).toBeUndefined();
  });
});
