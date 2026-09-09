/**
 * The arithmetic inputs for each slot.
 *
 * These live next to L4 rather than in `types.ts` because they are not part of
 * the shared model -- L1 and L3 have no business knowing how many wears a pair
 * of socks gets. They are the attribute vocabulary that lets L4 be pure
 * functions: every judgment that would otherwise need a model is a number here,
 * stated once, arguable in review.
 */

import type { EquipmentSlot, LocalAvailability } from '../types.js';

export type Sizing = 'laundry-cycle' | 'one-per-trip' | 'per-day';

export interface SlotSizing {
  sizing: Sizing;
  /**
   * How many days of wear before it has to be washed. Only read for
   * `laundry-cycle`. One means next to the skin.
   */
  wears_between_washes?: number;
  /** Fallback when a gap has no Item record to read `replaceable_locally` from. */
  typically_replaceable: LocalAvailability;
  /** Never cut for weight, never counted as waste. Non-use is the expected outcome. */
  contingency?: boolean;
  /**
   * Not a thing you pack. A property of the accommodation or the booking, which
   * has to appear in the plan as something to confirm -- but never as a gap,
   * because none of the five sourcing dispositions apply to a desk. The first
   * real L4 run recommended buying a video-call connection.
   */
  not_carried?: boolean;
}

const skin: SlotSizing = { sizing: 'laundry-cycle', wears_between_washes: 1, typically_replaceable: 'easy' };
const outer = (r: LocalAvailability = 'hard'): SlotSizing => ({ sizing: 'one-per-trip', typically_replaceable: r });

export const SLOT_SIZING: Record<EquipmentSlot, SlotSizing> = {
  // Next to the skin: one wear, then wash.
  baselayer_top: { sizing: 'laundry-cycle', wears_between_washes: 2, typically_replaceable: 'hard' },
  baselayer_bottom: { sizing: 'laundry-cycle', wears_between_washes: 3, typically_replaceable: 'hard' },
  underwear: skin,
  everyday_socks: skin,
  warm_socks: { sizing: 'laundry-cycle', wears_between_washes: 2, typically_replaceable: 'easy' },
  everyday_top: { sizing: 'laundry-cycle', wears_between_washes: 2, typically_replaceable: 'easy' },
  // Worn over something else, so it goes longer between washes.
  smart_casual_layer: { sizing: 'laundry-cycle', wears_between_washes: 4, typically_replaceable: 'easy' },
  presentable_top_video_call: { sizing: 'laundry-cycle', wears_between_washes: 3, typically_replaceable: 'easy' },
  presentable_evening_layer: { sizing: 'laundry-cycle', wears_between_washes: 4, typically_replaceable: 'easy' },
  presentable_outfit_full: { sizing: 'laundry-cycle', wears_between_washes: 6, typically_replaceable: 'hard' },
  everyday_trousers: { sizing: 'laundry-cycle', wears_between_washes: 7, typically_replaceable: 'easy' },
  swimwear: { sizing: 'laundry-cycle', wears_between_washes: 3, typically_replaceable: 'easy' },

  // One is enough however long the trip runs.
  insulating_midlayer: outer(),
  waterproof_shell: outer(),
  waterproof_trousers: outer(),
  warm_hat: outer('easy'),
  neck_protection: outer('easy'),
  glove_liners: outer('easy'),
  insulated_waterproof_gloves: outer(),
  walking_shoes_cold_wet: outer(),
  trail_footwear: outer(),
  warm_weather_footwear: outer('easy'),
  mountaineering_boots: outer(),
  snow_eye_protection: outer('easy'),
  sunglasses: outer('easy'),
  high_spf_skin_protection: { sizing: 'one-per-trip', typically_replaceable: 'easy' },
  quick_dry_towel: outer('easy'),

  skis: outer(),
  ski_boots: outer(),
  ski_poles: outer('easy'),
  lift_pass: outer('easy'),
  ski_helmet: outer(),
  crampons: outer(),
  ice_axe: outer(),
  climbing_harness: outer(),
  rope: outer(),
  crevasse_rescue_kit: outer(),
  climbing_helmet: outer(),

  shelter: outer(),
  sleeping_bag: outer(),
  sleeping_mat: outer(),
  cooking_system: outer(),
  water_treatment: outer('easy'),

  laptop: outer(),
  laptop_carry: outer('easy'),
  power_adapter: outer('easy'),
  power_bank: outer('easy'),
  device_charging: outer('easy'),
  headphones: outer('easy'),
  // Not carried. A property of the accommodation, sized as one so it shows up
  // in the plan as something to confirm rather than something to pack.
  call_grade_connectivity: { sizing: 'one-per-trip', typically_replaceable: 'no', not_carried: true },
  desk_workspace: { sizing: 'one-per-trip', typically_replaceable: 'no', not_carried: true },

  travel_documents: { sizing: 'one-per-trip', typically_replaceable: 'no' },
  prescription_medication: { sizing: 'one-per-trip', typically_replaceable: 'no', contingency: true },
  first_aid_kit: { sizing: 'one-per-trip', typically_replaceable: 'easy', contingency: true },
  toiletries: { sizing: 'one-per-trip', typically_replaceable: 'easy' },

  main_bag: outer(),
  daypack: outer('easy'),
  packing_organisation: outer('easy'),

  meals: { sizing: 'per-day', typically_replaceable: 'easy' },
};

/**
 * How many to carry. Arithmetic, never judgment.
 *
 * `needed_days` is how many days inside the longest laundry-free run actually
 * require the slot -- not the trip length, and not the run length either. A
 * garment needed on four days of a twenty-day dry stretch needs sizing for
 * four.
 */
export const BUFFER = 1;

export function quantityFor(slot: EquipmentSlot, neededDaysInRun: number): number {
  const s = SLOT_SIZING[slot];
  if (s.sizing === 'one-per-trip') return 1;
  if (s.sizing === 'per-day') return Math.max(1, neededDaysInRun);
  const wears = s.wears_between_washes ?? 1;
  if (neededDaysInRun <= 0) return 0;
  return Math.ceil(neededDaysInRun / wears) + BUFFER;
}
