/**
 * The wardrobe, corrected by what the traveller has told us since.
 *
 * `specs/wardrobe.json` is the baseline. It is a file someone maintains by
 * hand, so it is out of date the moment they buy something, lose something, or
 * wear a pair of socks through. An `inventory_update` decision is the
 * correction, and it outranks the file exactly as a `leg_field` decision
 * outranks research: the person knows what is in their cupboard.
 *
 * Pure functions. Nothing here reads the disk.
 */

import type { Decision, Item } from '../types.js';

export interface InventoryUpdate {
  item_id: string;
  action: 'acquired' | 'no_longer_available' | 'quantity_changed';
  quantity?: number;
  reasoning: string;
  attributes?: NonNullable<
    Extract<NonNullable<Decision['resolves']>, { target: 'inventory_update' }>['attributes']
  >;
  decision_id: string;
}

export function inventoryUpdatesFrom(decisions: Decision[]): InventoryUpdate[] {
  const out: InventoryUpdate[] = [];
  for (const d of decisions) {
    const r = d.resolves;
    if (r && 'target' in r && r.target === 'inventory_update') {
      out.push({
        item_id: r.item_id,
        action: r.action,
        quantity: r.quantity,
        reasoning: r.reasoning,
        attributes: r.attributes,
        decision_id: d.decision_id,
      });
    }
  }
  return out;
}

/**
 * What is missing before an update can be applied, as a sentence naming the
 * fields. Empty means it is applicable.
 *
 * Acquiring something the wardrobe has never heard of needs enough to weigh it
 * and to match it: an item with no weight vanishes from the capacity check, and
 * an item that satisfies nothing answers no requirement and may as well not
 * have been bought.
 */
export function whyNotApplicable(update: InventoryUpdate, known: Set<string>): string | undefined {
  const exists = known.has(update.item_id);

  if (update.action === 'acquired') {
    if (exists) return undefined;
    if (!update.attributes) {
      return (
        `"${update.item_id}" is not in the wardrobe and no attributes were supplied. ` +
        'Either use one of the existing item_ids, or supply attributes with name, category, ' +
        'weight_grams, criticality, replaceable_locally, rentable_locally and satisfies ' +
        '(at least one capability slot). Without a weight it cannot be counted against the bag, ' +
        'and without satisfies it answers no requirement.'
      );
    }
    return undefined;
  }

  if (!exists) {
    return (
      `"${update.item_id}" is not in the wardrobe, so there is nothing to mark ` +
      `${update.action === 'no_longer_available' ? 'unavailable' : 'a different quantity'}. ` +
      'Check the item_id against the wardrobe, or use action "acquired" with attributes if this is new.'
    );
  }

  if (update.action === 'quantity_changed' && update.quantity === undefined) {
    return `"${update.item_id}": action "quantity_changed" needs a quantity. Say how many they now have.`;
  }

  return undefined;
}

/**
 * The wardrobe as it actually stands. Later decisions win over earlier ones for
 * the same item, so changing your mind twice lands where you left it.
 */
export function applyInventoryUpdates(
  wardrobe: Item[],
  decisions: Decision[],
): { items: Item[]; applied: InventoryUpdate[]; skipped: { update: InventoryUpdate; why: string }[] } {
  const byId = new Map(wardrobe.map((i) => [i.item_id, { ...i }]));
  const known = new Set(byId.keys());
  const applied: InventoryUpdate[] = [];
  const skipped: { update: InventoryUpdate; why: string }[] = [];

  for (const update of inventoryUpdatesFrom(decisions)) {
    const why = whyNotApplicable(update, known);
    if (why) {
      // Recorded rather than thrown. A malformed update is the traveller's
      // information half-captured, and dropping it silently is the failure this
      // whole mechanism exists to prevent.
      skipped.push({ update, why });
      continue;
    }

    const existing = byId.get(update.item_id);

    if (update.action === 'acquired') {
      if (existing) {
        existing.quantity_owned = Math.max(existing.quantity_owned, update.quantity ?? 1);
      } else {
        const a = update.attributes!;
        byId.set(update.item_id, {
          item_id: update.item_id,
          name: a.name,
          category: a.category,
          weight_grams: a.weight_grams,
          criticality: a.criticality,
          quantity_owned: update.quantity ?? 1,
          replaceable_locally: a.replaceable_locally,
          rentable_locally: a.rentable_locally,
          satisfies: a.satisfies,
          ...(a.wash_before_reuse !== undefined ? { wash_before_reuse: a.wash_before_reuse } : {}),
          ...(a.contingency !== undefined ? { contingency: a.contingency } : {}),
          notes: `Added by decision ${update.decision_id}: ${update.reasoning}`,
        });
        known.add(update.item_id);
      }
    } else if (update.action === 'no_longer_available') {
      existing!.quantity_owned = 0;
      existing!.notes = `Marked unavailable by decision ${update.decision_id}: ${update.reasoning}`;
    } else {
      existing!.quantity_owned = update.quantity!;
      existing!.notes = `Quantity set by decision ${update.decision_id}: ${update.reasoning}`;
    }

    applied.push(update);
  }

  return { items: [...byId.values()], applied, skipped };
}
