/**
 * L3 — attire profile, day by day.
 *
 * STUB. A hardcoded map from activity type to capability slots, no model call.
 * The real version is one main-agent call against a strict schema with both L2
 * branches in context. See src/prompts/l3-profile.md.
 *
 * What is real here is the netting. Capabilities a leg supplies are subtracted
 * before any entry is generated. write_profile rejects the output if one slips
 * through, so the rule holds whether or not the model behaves.
 *
 * No wardrobe access. Slots name a function, never a product and never a count.
 */

import type { ActivityType, Day, Leg, Necessity, ProfileEntry, StageResult } from '../types.js';
import { writeProfile } from '../tools/handlers.js';
import { isDayKey, legKey } from '../store/keys.js';
import type { TripStore } from '../store/store.js';
import { readLegs } from './l2.js';

interface Slot {
  capability: string;
  necessity: Necessity;
  rationale: string;
  confidence: number;
}

const s = (capability: string, necessity: Necessity, rationale: string, confidence: number): Slot => ({
  capability,
  necessity,
  rationale,
  confidence,
});

const SKI_CORE: Slot[] = [
  s('skis', 'required', 'Lift-served skiing requires skis.', 0.95),
  s('ski boots', 'required', 'Lift-served skiing requires boots.', 0.95),
  s('poles', 'recommended', 'Standard for lift-served skiing at this level.', 0.8),
  s('lift pass', 'required', 'No lift access without one.', 0.95),
  s('waterproof shell, hood, taped seams', 'required', 'Exposed alpine terrain, no natural shelter. Water-resistant is not sufficient where contact with snow is repeated.', 0.75),
  s('insulating midlayer, packable', 'required', 'Range within a single day runs from below freezing on a lift to above freezing in the village.', 0.7),
  s('eye protection rated for snow glare', 'required', 'High UV on snow at altitude, present under cloud.', 0.75),
  s('insulated waterproof gloves', 'required', 'Hands are the first thing to wet out and the hardest to recover.', 0.75),
  s('high-SPF skin protection', 'required', 'Reflected UV on snow at altitude.', 0.7),
  s('helmet', 'required', 'Standard for lift-served skiing. Not listed among the centre inclusions, so it is carried as a requirement until confirmed otherwise.', 0.35),
];

const BEGINNER_EXTRA: Slot[] = [
  s('warmer baselayer for stationary periods', 'required', 'Instruction and lift queues mean long periods generating no heat. Skill level, not temperature, drives this.', 0.7),
  s('waterproof trousers', 'required', 'Repeated falls into snow at beginner level. A competent skier at the same temperature does not need this.', 0.7),
  s('spare dry gloves', 'recommended', 'Gloves wet out faster with repeated snow contact than they dry overnight.', 0.6),
];

const BY_ACTIVITY: Record<ActivityType, Slot[]> = {
  transit: [
    s('documents reachable without opening the main bag', 'required', 'Border crossing with biometric registration. Documents are A-tier and not replaceable locally.', 0.9),
    s('layering for cabin and transfer temperature', 'recommended', 'Long transfers between heated and unheated space.', 0.6),
  ],
  city: [
    s('weatherproof outer layer for walking', 'required', 'Daily walking in damp conditions near freezing.', 0.7),
    s('footwear for cold wet pavement', 'required', 'Walking to class and around town on wet ground.', 0.7),
  ],
  study: [
    s('carry for laptop and notebook', 'required', 'Laptop travels to class daily on this leg.', 0.8),
    s('smart-casual layer for a classroom', 'recommended', 'Indoor and outdoor swing across the teaching day.', 0.6),
  ],
  professional_remote: [
    s('presentable upper body for video calls', 'required', 'Video calls on work days. Chest up only, which is a materially cheaper requirement than a full outfit.', 0.85),
    s('power adapter for local outlets', 'required', 'Home plug standard differs. Work block is A-tier on work legs.', 0.9),
    s('call-grade connectivity at the accommodation', 'required', 'Cafes shut at 19:00 and the working block runs to midnight, so all work happens where they sleep.', 0.8),
  ],
  professional: [
    s('presentable full outfit', 'required', 'A norm that cannot be improvised abroad in the right size.', 0.8),
  ],
  social_evening: [
    s('presentable evening layer', 'recommended', 'The most common thing people wish they had packed.', 0.6),
  ],
  language_exchange: [
    s('presentable evening layer', 'recommended', 'Evening social setting, not travel wear.', 0.6),
  ],
  ski_resort_day: SKI_CORE,
  ski_resort_day_beginner: [...SKI_CORE, ...BEGINNER_EXTRA],
  day_hike: [s('trail footwear', 'required', 'Unpaved ground.', 0.7)],
  multiday_hike: [s('self-supported sleep system', 'required', 'No resupply or shelter.', 0.8)],
  altitude_ascent: [s('wide-range layering system', 'required', 'Large temperature swing within 24 hours.', 0.7)],
  beach: [s('quick-dry layer', 'recommended', 'Water and sun exposure.', 0.6)],
  day_tour: [s('smart-casual daytime layer', 'recommended', 'Moderate walking, sun exposure.', 0.5)],
};

export async function runL3(store: TripStore, tripId: string): Promise<StageResult<ProfileEntry[]>> {
  const legs = readLegs(store, tripId);
  const byLeg = new Map<string, Leg>(legs.map((l) => [l.leg_id, l]));

  const days: Day[] = legs.flatMap((l) =>
    store
      .keys(legKey(tripId, l.leg_id))
      .filter(isDayKey)
      .map((k) => store.get<Day>(k)!)
      .sort((a, b) => a.date.localeCompare(b.date)),
  );

  const entries: ProfileEntry[] = [];
  let nettedOut = 0;

  for (const day of days) {
    const leg = byLeg.get(day.leg_id)!;
    // Netting comes before requirements. Subtract what the leg supplies and
    // reclaims, then generate. Not the other way round.
    const supplied = new Set(leg.equipment_provided_on_site.map((c) => c.toLowerCase()));

    const seen = new Set<string>();
    for (const activity of day.activity_type) {
      for (const slot of BY_ACTIVITY[activity] ?? []) {
        const keyed = slot.capability.toLowerCase();
        if (supplied.has(keyed)) {
          nettedOut++;
          continue;
        }
        if (seen.has(keyed)) continue;
        seen.add(keyed);
        entries.push({
          day_id: day.day_id,
          capability_needed: slot.capability,
          necessity: slot.necessity,
          rationale: slot.rationale,
          confidence: slot.confidence,
        });
      }
    }
  }

  const result = writeProfile(store, tripId, { entries });
  if (!result.ok) throw new Error(`L3 stub produced a profile its own tool rejected: ${result.error}`);

  console.log(`  [L3] ${nettedOut} capability instances netted out as supplied on site`);
  return { stage: 'L3', stubbed: true, keysWritten: result.keysWritten, output: entries };
}
