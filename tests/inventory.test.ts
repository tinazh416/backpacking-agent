/**
 * The wardrobe file is a baseline. An inventory_update decision is the
 * correction, and it wins -- the person knows what is in their cupboard.
 */

import { describe, expect, it } from 'vitest';
import { applyInventoryUpdates, whyNotApplicable } from '../src/l4/inventory.js';
import { TripStore } from '../src/store/store.js';
import {
  applyInvalidation,
  effectsForDecisionTarget,
  planInvalidation,
} from '../src/l6/invalidate.js';
import { decisionKey, matchKey, profileKey } from '../src/store/keys.js';
import { recordDecision } from '../src/tools/handlers.js';
import type { Decision, Item } from '../src/types.js';

const fleece: Item = {
  item_id: 'fleece',
  name: 'Fleece',
  category: 'outerwear',
  weight_grams: 400,
  criticality: 'A',
  quantity_owned: 1,
  replaceable_locally: 'hard',
  rentable_locally: 'no',
  satisfies: ['insulating_midlayer'],
};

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

type InventoryResolve = Extract<
  NonNullable<Decision['resolves']>,
  { target: 'inventory_update' }
>;

const acquiredDownJacket = decision(
  {
    target: 'inventory_update',
    item_id: 'down-jacket',
    action: 'acquired',
    reasoning: 'bought last week',
    attributes: {
      name: 'Down jacket',
      category: 'outerwear',
      weight_grams: 350,
      criticality: 'A',
      replaceable_locally: 'hard',
      rentable_locally: 'hard',
      satisfies: ['insulating_midlayer'],
    },
  },
  'dec-down-jacket',
);

describe('whyNotApplicable', () => {
  const known = new Set(['fleece']);

  it('accepts acquiring something already in the wardrobe', () => {
    expect(
      whyNotApplicable(
        { item_id: 'fleece', action: 'acquired', reasoning: 'another one', decision_id: 'd' },
        known,
      ),
    ).toBeUndefined();
  });

  it('REFUSES an unknown acquired item with no attributes, naming what is missing', () => {
    const why = whyNotApplicable(
      { item_id: 'down-jacket', action: 'acquired', reasoning: 'bought it', decision_id: 'd' },
      known,
    );
    expect(why).toContain('weight_grams');
    expect(why).toContain('satisfies');
    // The repair instruction says why, not only what.
    expect(why).toContain('counted against the bag');
  });

  it('accepts an unknown acquired item that carries attributes', () => {
    const r = acquiredDownJacket.resolves as InventoryResolve;
    expect(
      whyNotApplicable(
        {
          item_id: r.item_id,
          action: r.action,
          reasoning: r.reasoning,
          attributes: r.attributes,
          decision_id: 'd',
        },
        known,
      ),
    ).toBeUndefined();
  });

  it('refuses marking an unknown item unavailable', () => {
    const why = whyNotApplicable(
      { item_id: 'ghost', action: 'no_longer_available', reasoning: 'lost it', decision_id: 'd' },
      known,
    );
    expect(why).toContain('nothing to mark');
  });

  it('refuses a quantity change with no quantity', () => {
    const why = whyNotApplicable(
      { item_id: 'fleece', action: 'quantity_changed', reasoning: 'some', decision_id: 'd' },
      known,
    );
    expect(why).toContain('needs a quantity');
  });
});

describe('applyInventoryUpdates', () => {
  it('ADDS AN ACQUIRED ITEM the file has never heard of', () => {
    const { items, applied } = applyInventoryUpdates([fleece], [acquiredDownJacket]);
    expect(applied).toHaveLength(1);
    const added = items.find((i) => i.item_id === 'down-jacket')!;
    expect(added.weight_grams).toBe(350);
    expect(added.quantity_owned).toBe(1);
    expect(added.satisfies).toEqual(['insulating_midlayer']);
    expect(added.notes).toContain('dec-down-jacket');
  });

  it('OVERRIDES THE FILE rather than being overridden by it', () => {
    // The precedence that matters: wardrobe.json says one fleece, the traveller
    // says it is gone. The traveller wins.
    const { items } = applyInventoryUpdates(
      [fleece],
      [
        decision({
          target: 'inventory_update',
          item_id: 'fleece',
          action: 'no_longer_available',
          reasoning: 'left it at home',
        }),
      ],
    );
    expect(items.find((i) => i.item_id === 'fleece')!.quantity_owned).toBe(0);
  });

  it('sets an explicit quantity', () => {
    const { items } = applyInventoryUpdates(
      [fleece],
      [
        decision({
          target: 'inventory_update',
          item_id: 'fleece',
          action: 'quantity_changed',
          quantity: 3,
          reasoning: 'found two more',
        }),
      ],
    );
    expect(items.find((i) => i.item_id === 'fleece')!.quantity_owned).toBe(3);
  });

  it('takes the later decision when the traveller changes their mind twice', () => {
    const { items } = applyInventoryUpdates(
      [fleece],
      [
        decision(
          {
            target: 'inventory_update',
            item_id: 'fleece',
            action: 'quantity_changed',
            quantity: 3,
            reasoning: 'a',
          },
          'd1',
        ),
        decision(
          {
            target: 'inventory_update',
            item_id: 'fleece',
            action: 'no_longer_available',
            reasoning: 'b',
          },
          'd2',
        ),
      ],
    );
    expect(items.find((i) => i.item_id === 'fleece')!.quantity_owned).toBe(0);
  });

  it('skips an inapplicable update and says why, rather than throwing', () => {
    const { items, applied, skipped } = applyInventoryUpdates(
      [fleece],
      [
        decision({
          target: 'inventory_update',
          item_id: 'mystery',
          action: 'acquired',
          reasoning: 'bought something',
        }),
      ],
    );
    expect(applied).toHaveLength(0);
    expect(skipped[0].why).toContain('no attributes were supplied');
    expect(items).toHaveLength(1);
  });

  it('leaves the wardrobe alone when no decision touches inventory', () => {
    const { items, applied } = applyInventoryUpdates(
      [fleece],
      [
        decision({
          target: 'gap_disposition',
          capability_needed: 'waterproof_shell',
          recommendation: 'rent',
        }),
      ],
    );
    expect(applied).toHaveLength(0);
    expect(items).toEqual([fleece]);
  });

  it('does not mutate the wardrobe it was given', () => {
    const original = { ...fleece };
    applyInventoryUpdates(
      [fleece],
      [
        decision({
          target: 'inventory_update',
          item_id: 'fleece',
          action: 'quantity_changed',
          quantity: 9,
          reasoning: 'x',
        }),
      ],
    );
    expect(fleece).toEqual(original);
  });
});

describe('record_decision validation', () => {
  const store = () => new TripStore('inv', 'state-test-never-written');

  it('refuses an unusable acquired item with a repair instruction', () => {
    const r = recordDecision(
      store(),
      'inv',
      {
        decision_id: 'd',
        subject: 's',
        choice: 'c',
        reasoning: 'r',
        resolves: {
          target: 'inventory_update',
          item_id: 'down-jacket',
          action: 'acquired',
          reasoning: 'bought it',
        },
      },
      new Set(['fleece']),
    );
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.error).toContain('satisfies');
      expect(r.error).toContain('Known item_ids include: fleece');
    }
  });

  it('accepts it once the attributes are there', () => {
    const r = recordDecision(
      store(),
      'inv',
      {
        decision_id: 'd',
        subject: 's',
        choice: 'c',
        reasoning: 'r',
        resolves: acquiredDownJacket.resolves as object,
      },
      new Set(['fleece']),
    );
    expect(r.ok).toBe(true);
  });
});

describe('inventory_update through a re-plan', () => {
  it('reaches the arithmetic and never the profile', () => {
    expect(effectsForDecisionTarget('inventory_update')).toEqual(['sourcing']);
  });

  it('SURVIVES applyInvalidation and still corrects the wardrobe', () => {
    const s = new TripStore('inv2', 'state-test-never-written');
    s.put(profileKey('inv2'), [{ day_id: 'd1' }], 'L3');
    s.put(matchKey('inv2'), { gaps: [] }, 'L4');
    s.put(decisionKey('inv2', 'dec-down-jacket'), acquiredDownJacket, 'L5');

    const plan = planInvalidation(s, [], [], ['logistics:inclusions']);
    applyInvalidation(s, plan);

    expect(s.has(profileKey('inv2'))).toBe(false);
    const survived = s.get<Decision>(decisionKey('inv2', 'dec-down-jacket'))!;
    const { items } = applyInventoryUpdates([fleece], [survived]);
    expect(items.map((i) => i.item_id)).toContain('down-jacket');
  });
});
