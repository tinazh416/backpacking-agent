/**
 * Authoritative field names and shapes. Spec section 9 is the conceptual model;
 * this file is the contract. When they disagree, one of them is a bug.
 */

// ---------------------------------------------------------------------------
// Closed vocabularies. Spec section 9.
//
// These come from six real trips. Adding a value should mean a real leg needed
// one. A fixture that wants a value not listed here is a finding to record,
// not a schema to widen.
// ---------------------------------------------------------------------------

export const ACTIVITY_TYPES = [
  'study',
  'professional',
  'professional_remote',
  'language_exchange',
  'social_evening',
  'city',
  'beach',
  'day_hike',
  'multiday_hike',
  'altitude_ascent',
  'ski_resort_day',
  'ski_resort_day_beginner',
  'day_tour',
  'transit',
] as const;
export type ActivityType = (typeof ACTIVITY_TYPES)[number];

export const CLIMATE_BANDS = [
  'temperate',
  'cool_wet',
  'continental',
  'hot_dry',
  'hot_humid',
  'temperate_highland',
  'dry_continental',
  'mediterranean',
  'cold_wet_windy',
  'cold_altitude',
  'alpine_winter_low',
  'alpine_winter_high',
] as const;
export type ClimateBand = (typeof CLIMATE_BANDS)[number];

export const PATTERNS = [
  'hub_and_spoke',
  'continuous_movement',
  'sequential_bases',
  'standalone',
] as const;
export type Pattern = (typeof PATTERNS)[number];

/** `possible` is not a synonym for `occasional`. Sizing treats it as `none` until L2.1 confirms. */
export const LAUNDRY_ACCESS = ['frequent', 'occasional', 'possible', 'none'] as const;
export type LaundryAccess = (typeof LAUNDRY_ACCESS)[number];

export const CARRY_MODES = ['base', 'subset_from_base', 'all_carried'] as const;
export type CarryMode = (typeof CARRY_MODES)[number];

/** What is carried on a normal day of the leg. Not what is carried between legs. */
export const DAILY_LOADS = ['laptop_daily', 'daypack_only', 'full_pack', 'none'] as const;
export type DailyLoad = (typeof DAILY_LOADS)[number];

export const ELEVATION_BANDS = ['sea_level', 'lowland', 'montane', 'subalpine', 'alpine'] as const;
export type ElevationBand = (typeof ELEVATION_BANDS)[number];

export const EXPOSURES = ['sheltered', 'mixed', 'exposed'] as const;
export type Exposure = (typeof EXPOSURES)[number];

export const CRITICALITY = ['A', 'B', 'C'] as const;
export type Criticality = (typeof CRITICALITY)[number];

export const LOCAL_AVAILABILITY = ['easy', 'hard', 'no'] as const;
export type LocalAvailability = (typeof LOCAL_AVAILABILITY)[number];

export const NECESSITY = ['required', 'recommended', 'optional'] as const;
export type Necessity = (typeof NECESSITY)[number];

export const RECOMMENDATIONS = [
  'buy_before',
  'buy_en_route',
  'rent',
  'substitute',
  'accept_risk',
] as const;
export type Recommendation = (typeof RECOMMENDATIONS)[number];

/** `stated-default` must surface as low-confidence, never be included silently. */
export const BASES = ['laundry-cycle', 'one-per-trip', 'per-day', 'stated-default'] as const;
export type Basis = (typeof BASES)[number];

export const RESEARCH_SOURCES = ['climatology', 'forecast'] as const;
export type ResearchSource = (typeof RESEARCH_SOURCES)[number];

// ---------------------------------------------------------------------------
// Records. Spec section 9.
// ---------------------------------------------------------------------------

export interface Item {
  item_id: string;
  name: string;
  category: string;
  weight_grams: number;
  consumable?: boolean;
  wash_before_reuse?: boolean;
  criticality: Criticality;
  owned?: boolean;
  quantity_owned: number;
  replaceable_locally: LocalAvailability;
  /** A separate fact from replaceable_locally. A helmet is expensive to buy and trivial to rent. */
  rentable_locally?: LocalAvailability;
  contingency?: boolean;
  condition_note?: string;
  notes?: string;
}

export interface TravellerBlock {
  nationality: string;
  residence: string;
  plug_standard_home: string;
  /** Skill level is a requirements input, not biography. A beginner needs warmer kit at the same temperature. */
  ski_level_at_departure?: string;
  ski_level_target?: string;
  french_level_at_departure?: string;
  french_level_target?: string;
}

export interface WorkBlock {
  mode: 'remote' | 'onsite' | 'none';
  home_timezone: string;
  trip_timezone: string;
  offset_hours: number;
  /** The field that does the work: local hours, not nominal ones. */
  required_hours_local: string;
  work_legs: string[];
  video_calls: boolean;
  days_off: string[];
  hard_requirements: string[];
}

export interface EntryBlock {
  regime: string;
  allowance: string;
  days_used_this_trip: number;
  visa_required: boolean;
  passport_validity_required: string;
  authorisations: { name: string; status: string; note?: string }[];
}

/** A capability the trip needs that is a skill rather than an item. Named and flagged; the trip is still planned. */
export interface ScopeFlag {
  capability: string;
  reason: string;
  recommendation: string;
}

export interface Trip {
  trip_id: string;
  name: string;
  start_date: string;
  duration_days: number;
  party_size: number;
  bag_capacity_grams: number;
  pattern: Pattern;
  laundry_preference: string;
  rental_openness: string;
  traveller: TravellerBlock;
  work: WorkBlock;
  entry: EntryBlock;
  scopeFlags: ScopeFlag[];
}

export interface Leg {
  leg_id: string;
  trip_id: string;
  location: string;
  start_date: string;
  duration_days: number;
  role: string;
  accommodation: string;
  climate_band: ClimateBand;
  laundry_access: LaundryAccess;
  carry_mode: CarryMode;
  /** Netted out before L3 generates capability needs. Skipping this gives a wrong answer, not a missing one. */
  equipment_provided_on_site: string[];
  daily_load: DailyLoad;
}

export interface Day {
  day_id: string;
  leg_id: string;
  date: string;
  /** Always a list. A weekday on a study exchange is ["study","city"] and often carries social_evening. */
  activity_type: ActivityType[];
  elevation_band: ElevationBand;
  exposure: Exposure;
  notes?: string;
}

export interface ResearchFinding {
  leg_id: string;
  day_id: string | null;
  topic: string;
  finding: string;
  source: ResearchSource;
  as_of: string;
  confidence: number;
  provenance: string;
  conflicts_with?: string[];
}

/** Generated by L3 from research alone, net of equipment_provided_on_site, before any wardrobe is considered. */
export interface ProfileEntry {
  day_id: string;
  capability_needed: string;
  necessity: Necessity;
  rationale: string;
  confidence: number;
}

export interface Requirement {
  trip_id: string;
  slot_role?: string;
  item_id?: string;
  qty_required: number;
  basis: Basis;
  longest_dry_run_days?: number;
  rationale: string;
  confidence: number;
}

export interface MatchEntry {
  capability_needed: string;
  item_id: string;
  match_score: number;
  rationale: string;
}

export interface Gap {
  trip_id: string;
  capability_needed: string;
  recommendation: Recommendation;
  reasoning: string;
  /** Which leg a buy_en_route item should be bought on. Not all en-route legs are equal. */
  sourcing_window?: string;
}

export interface Decision {
  decision_id: string;
  subject: string;
  choice: string;
  reasoning: string;
  decided_at: string;
}

export interface Question {
  question_id: string;
  asked: string;
  status: 'deferred' | 'declined' | 'answered';
  answer?: string;
  asked_at: string;
}

// ---------------------------------------------------------------------------
// Stage outputs.
// ---------------------------------------------------------------------------

export interface Itinerary {
  trip: Trip;
  legs: Leg[];
  days: Day[];
}

export interface WeightReport {
  /** Everything in the bag, summed. */
  carried_grams: number;
  /** Highest single-day carry, and the day it falls on. A distinct number from carried weight. */
  peak_daily_carry_grams: number;
  peak_daily_carry_day: string;
  capacity_grams: number;
  over_capacity_grams: number;
}

export interface MatchResult {
  matches: MatchEntry[];
  requirements: Requirement[];
  gaps: Gap[];
  weight: WeightReport;
}

export interface StageResult<T> {
  stage: string;
  stubbed: boolean;
  keysWritten: string[];
  output: T;
}
