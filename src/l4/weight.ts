/**
 * Weight sums. Carried weight and peak daily carry are two different numbers
 * and the plan reports both.
 *
 * Carried is what is in the bag. Daily carry is what leaves the room, and it is
 * `daily_load` at leg level that separates them -- a laptop carried for 42 days
 * and used on 15 sizes the daypack from the wrong weeks in both directions.
 */

import type { Day, EquipmentSlot, Item, Leg, WeightReport } from '../types.js';

export type Carried = Map<EquipmentSlot, { item: Item; quantity: number }[]>;

/** Slots that leave the accommodation on a `laptop_daily` day. */
const LAPTOP_DAY_SLOTS: EquipmentSlot[] = [
  'laptop',
  'laptop_carry',
  'power_adapter',
  'power_bank',
  'device_charging',
  'headphones',
  'travel_documents',
];

/** Slots that leave on a `daypack_only` day. */
const DAYPACK_SLOTS: EquipmentSlot[] = ['daypack', 'travel_documents', 'first_aid_kit', 'water_treatment'];

function weightOf(carried: Carried, slots: EquipmentSlot[]): number {
  let total = 0;
  for (const slot of slots) {
    for (const a of carried.get(slot) ?? []) total += a.item.weight_grams * a.quantity;
  }
  return total;
}

export function totalCarriedGrams(carried: Carried): number {
  let total = 0;
  for (const assignments of carried.values()) {
    for (const a of assignments) total += a.item.weight_grams * a.quantity;
  }
  return total;
}

export function weightReport(
  carried: Carried,
  legs: Leg[],
  days: Day[],
  capacityGrams: number,
): WeightReport {
  const carriedGrams = totalCarriedGrams(carried);
  const byLeg = new Map(legs.map((l) => [l.leg_id, l]));

  let peak = 0;
  let peakDay = '';
  for (const day of days) {
    const load = byLeg.get(day.leg_id)?.daily_load ?? 'none';
    const grams =
      load === 'full_pack'
        ? carriedGrams
        : load === 'laptop_daily'
          ? weightOf(carried, LAPTOP_DAY_SLOTS)
          : load === 'daypack_only'
            ? weightOf(carried, DAYPACK_SLOTS)
            : 0;
    if (grams > peak) {
      peak = grams;
      peakDay = day.day_id;
    }
  }

  return {
    carried_grams: carriedGrams,
    peak_daily_carry_grams: peak,
    peak_daily_carry_day: peakDay,
    capacity_grams: capacityGrams,
    // Stated, never used to trim the list silently.
    over_capacity_grams: Math.max(0, carriedGrams - capacityGrams),
  };
}
