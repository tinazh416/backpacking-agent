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

/**
 * What each band was learned from, and how much evidence sits behind it.
 * Spec section 9 records this; L1 needs it too, because a bare enum name is not
 * enough to choose between `cool_wet` and `cold_wet_windy` and the first real
 * run picked the wrong one for a town the spec lists under `cool_wet` by name.
 */
export const CLIMATE_BAND_NOTES: Record<(typeof CLIMATE_BANDS)[number], string> = {
  temperate: 'Sao Paulo, Buenos Aires, Uruguay. Two trips, supports a rule.',
  cool_wet: 'UK, Netherlands, Denmark, Annecy. Two trips, supports a rule. Cold and damp near freezing, low cloud, wet ground rather than snow.',
  continental: 'Czech, Austria, Munich. Two trips, supports a rule.',
  hot_dry: 'Madrid, Sevilla. One trip, weak.',
  hot_humid: 'Rio. One trip, weak.',
  temperate_highland: 'Minas Gerais. One trip, weak.',
  dry_continental: 'Mendoza. One trip, weak.',
  mediterranean: 'Barcelona. One trip, weak.',
  cold_wet_windy: 'Torres del Paine. One trip, weak. Sea level and maritime -- not a synonym for a cold damp town.',
  cold_altitude: 'Acatenango. One trip, weak. Dry, tropical latitude.',
  alpine_winter_low: 'Chamonix. No evidence yet. Sheltered valley around 1000m.',
  alpine_winter_high: 'Val Thorens, Tignes. No evidence yet. Above the treeline, roughly 2000m and up, no natural shelter.',
};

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

/**
 * What L1 is allowed to declare. Narrower than the full vocabulary on purpose.
 *
 * L1 reads prose; it cannot confirm a machine exists. `frequent` and
 * `occasional` are findings, and finding things out is L2.1's job. Restricting
 * the writer rather than trusting the prompt is the fix for the first real run,
 * where Annecy came back `frequent` on the strength of "should have a machine"
 * -- and because `possible` is sized as `none`, that upgrade produces too few of
 * something on the leg nobody had checked.
 *
 * LEG keys are write-once, so a leg keeps whatever L1 declared. A resolution
 * from L2.1 lands as a research record, and L4 reads it there.
 */
export const DECLARED_LAUNDRY_ACCESS = ['possible', 'none'] as const;
export type DeclaredLaundryAccess = (typeof DECLARED_LAUNDRY_ACCESS)[number];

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
// Equipment slots. A closed vocabulary with two producers.
//
// A leg's `equipment_provided_on_site` and L3's `capability_needed` both draw
// from this list, so netting compares vocabulary members rather than free
// strings. The first skeleton run showed why it has to: the leg said "boots",
// L3 said "ski boots", string equality missed, and ski boots survived into the
// requirements for three all-inclusive weeks with nothing detecting it.
//
// Slots name a FUNCTION, never a product and never a count. `insulating_midlayer`
// is a slot; a brand is L4's business and a quantity is arithmetic.
//
// Derived from the six trips plus the Mount Baker fixture. A trip needing a slot
// that is not here is a finding to record, not a value to add quietly.
// ---------------------------------------------------------------------------

export const EQUIPMENT_SLOTS = [
  // upper body
  'baselayer_top',
  'everyday_top',
  'insulating_midlayer',
  'waterproof_shell',
  'presentable_top_video_call',
  'presentable_outfit_full',
  'presentable_evening_layer',
  'smart_casual_layer',
  // lower body
  'baselayer_bottom',
  'everyday_trousers',
  'waterproof_trousers',
  // extremities
  'warm_hat',
  'neck_protection',
  'glove_liners',
  'insulated_waterproof_gloves',
  'warm_socks',
  'everyday_socks',
  'underwear',
  // footwear
  'walking_shoes_cold_wet',
  'trail_footwear',
  'warm_weather_footwear',
  'mountaineering_boots',
  // eyes and skin
  'snow_eye_protection',
  'sunglasses',
  'high_spf_skin_protection',
  // lift-served skiing
  'skis',
  'ski_boots',
  'ski_poles',
  'lift_pass',
  'ski_helmet',
  // technical mountaineering: skills as much as items, so these travel with a scopeFlag
  'crampons',
  'ice_axe',
  'climbing_harness',
  'rope',
  'crevasse_rescue_kit',
  'climbing_helmet',
  // self-supported camp
  'shelter',
  'sleeping_bag',
  'sleeping_mat',
  'cooking_system',
  'water_treatment',
  // work
  'laptop',
  'laptop_carry',
  'power_adapter',
  'power_bank',
  'device_charging',
  'call_grade_connectivity',
  'desk_workspace',
  'headphones',
  // documents and health
  'travel_documents',
  'prescription_medication',
  'first_aid_kit',
  'toiletries',
  // carry
  'main_bag',
  'daypack',
  'packing_organisation',
  // water
  'swimwear',
  'quick_dry_towel',
  // supplied by a leg rather than carried
  'meals',
] as const;
export type EquipmentSlot = (typeof EQUIPMENT_SLOTS)[number];

export interface SlotDefinition {
  /** Functional description used in terminal output. Never a product name. */
  label: string;
  category: string;
  /**
   * Whether the slot is typically rentable where a leg has relevant retail.
   * A default only: L2.1 reports actual availability per leg and overrides it.
   * It exists because a gap has no Item record to read `rentable_locally` from,
   * and rent-before-buy fires on gaps.
   */
  typically_rentable: LocalAvailability;
}

export const SLOT_DEFS: Record<EquipmentSlot, SlotDefinition> = {
  baselayer_top: { label: 'baselayer top', category: 'tops', typically_rentable: 'no' },
  everyday_top: { label: 'everyday top', category: 'tops', typically_rentable: 'no' },
  insulating_midlayer: { label: 'insulating midlayer, packable', category: 'outerwear', typically_rentable: 'hard' },
  waterproof_shell: { label: 'waterproof shell, hood, taped seams', category: 'outerwear', typically_rentable: 'easy' },
  presentable_top_video_call: { label: 'presentable upper body for video calls', category: 'tops', typically_rentable: 'no' },
  presentable_outfit_full: { label: 'presentable full outfit', category: 'tops', typically_rentable: 'hard' },
  presentable_evening_layer: { label: 'presentable evening layer', category: 'tops', typically_rentable: 'no' },
  smart_casual_layer: { label: 'smart-casual layer', category: 'tops', typically_rentable: 'no' },
  baselayer_bottom: { label: 'baselayer bottoms', category: 'bottoms', typically_rentable: 'no' },
  everyday_trousers: { label: 'everyday trousers', category: 'bottoms', typically_rentable: 'no' },
  waterproof_trousers: { label: 'waterproof trousers', category: 'bottoms', typically_rentable: 'easy' },
  warm_hat: { label: 'warm hat', category: 'outerwear', typically_rentable: 'no' },
  neck_protection: { label: 'neck and face protection', category: 'outerwear', typically_rentable: 'no' },
  glove_liners: { label: 'glove liners', category: 'outerwear', typically_rentable: 'no' },
  insulated_waterproof_gloves: { label: 'insulated waterproof gloves', category: 'outerwear', typically_rentable: 'hard' },
  warm_socks: { label: 'warm socks', category: 'footwear', typically_rentable: 'no' },
  everyday_socks: { label: 'everyday socks', category: 'footwear', typically_rentable: 'no' },
  underwear: { label: 'underwear', category: 'footwear', typically_rentable: 'no' },
  walking_shoes_cold_wet: { label: 'footwear for cold wet pavement', category: 'footwear', typically_rentable: 'no' },
  trail_footwear: { label: 'trail footwear', category: 'footwear', typically_rentable: 'hard' },
  warm_weather_footwear: { label: 'warm-weather footwear', category: 'footwear', typically_rentable: 'no' },
  mountaineering_boots: { label: 'crampon-compatible mountaineering boots', category: 'footwear', typically_rentable: 'easy' },
  snow_eye_protection: { label: 'eye protection rated for snow glare', category: 'gear', typically_rentable: 'hard' },
  sunglasses: { label: 'sunglasses', category: 'gear', typically_rentable: 'no' },
  high_spf_skin_protection: { label: 'high-SPF skin protection', category: 'toiletries', typically_rentable: 'no' },
  skis: { label: 'skis', category: 'gear', typically_rentable: 'easy' },
  ski_boots: { label: 'ski boots', category: 'footwear', typically_rentable: 'easy' },
  ski_poles: { label: 'ski poles', category: 'gear', typically_rentable: 'easy' },
  lift_pass: { label: 'lift pass', category: 'gear', typically_rentable: 'easy' },
  ski_helmet: { label: 'ski helmet', category: 'gear', typically_rentable: 'easy' },
  crampons: { label: 'crampons', category: 'gear', typically_rentable: 'easy' },
  ice_axe: { label: 'ice axe', category: 'gear', typically_rentable: 'easy' },
  climbing_harness: { label: 'climbing harness', category: 'gear', typically_rentable: 'easy' },
  rope: { label: 'glacier rope', category: 'gear', typically_rentable: 'easy' },
  crevasse_rescue_kit: { label: 'crevasse rescue kit', category: 'gear', typically_rentable: 'easy' },
  climbing_helmet: { label: 'climbing helmet', category: 'gear', typically_rentable: 'easy' },
  shelter: { label: 'shelter', category: 'gear', typically_rentable: 'easy' },
  sleeping_bag: { label: 'sleeping bag rated to the overnight low', category: 'gear', typically_rentable: 'easy' },
  sleeping_mat: { label: 'sleeping mat', category: 'gear', typically_rentable: 'easy' },
  cooking_system: { label: 'cooking system', category: 'gear', typically_rentable: 'easy' },
  water_treatment: { label: 'water treatment', category: 'gear', typically_rentable: 'no' },
  laptop: { label: 'laptop and charger', category: 'electronics', typically_rentable: 'hard' },
  laptop_carry: { label: 'carry for laptop and notebook', category: 'gear', typically_rentable: 'no' },
  power_adapter: { label: 'power adapter for local outlets', category: 'electronics', typically_rentable: 'no' },
  power_bank: { label: 'power bank', category: 'electronics', typically_rentable: 'no' },
  device_charging: { label: 'charging for phone and devices', category: 'electronics', typically_rentable: 'no' },
  call_grade_connectivity: { label: 'connectivity that holds a video call', category: 'logistics', typically_rentable: 'no' },
  desk_workspace: { label: 'desk at the accommodation', category: 'logistics', typically_rentable: 'no' },
  headphones: { label: 'headphones', category: 'electronics', typically_rentable: 'no' },
  travel_documents: { label: 'documents reachable without opening the main bag', category: 'documents', typically_rentable: 'no' },
  prescription_medication: { label: 'prescription medication', category: 'toiletries', typically_rentable: 'no' },
  first_aid_kit: { label: 'first aid kit', category: 'toiletries', typically_rentable: 'no' },
  toiletries: { label: 'wash kit', category: 'toiletries', typically_rentable: 'no' },
  main_bag: { label: 'main bag', category: 'gear', typically_rentable: 'hard' },
  daypack: { label: 'daypack', category: 'gear', typically_rentable: 'hard' },
  packing_organisation: { label: 'packing organisation', category: 'gear', typically_rentable: 'no' },
  swimwear: { label: 'swimwear', category: 'bottoms', typically_rentable: 'no' },
  quick_dry_towel: { label: 'quick-dry towel', category: 'gear', typically_rentable: 'no' },
  meals: { label: 'meals', category: 'provisions', typically_rentable: 'no' },
};

export function slotLabel(slot: EquipmentSlot): string {
  return SLOT_DEFS[slot].label;
}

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
  /** Capability slots this item can answer, best first. What lets L4 join without a model. */
  satisfies?: EquipmentSlot[];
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
  /** L1 may only declare `possible` or `none`. Resolution is L2.1 research. */
  laundry_access: DeclaredLaundryAccess;
  carry_mode: CarryMode;
  /** Netted out before L3 generates capability needs. Skipping this gives a wrong answer, not a missing one. */
  equipment_provided_on_site: EquipmentSlot[];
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
  /**
   * A finding that settles something L1 was not allowed to decide. The only
   * route by which a leg's laundry access becomes `frequent` or `occasional`:
   * LEG keys are write-once, so the leg record keeps saying `possible` and L4
   * reads the resolution from here.
   */
  resolves?: { field: 'laundry_access'; value: LaundryAccess };
}

/** Generated by L3 from research alone, net of equipment_provided_on_site, before any wardrobe is considered. */
export interface ProfileEntry {
  day_id: string;
  capability_needed: EquipmentSlot;
  necessity: Necessity;
  rationale: string;
  confidence: number;
}

export interface Requirement {
  trip_id: string;
  slot_role?: EquipmentSlot;
  item_id?: string;
  qty_required: number;
  basis: Basis;
  longest_dry_run_days?: number;
  rationale: string;
  confidence: number;
}

export interface MatchEntry {
  capability_needed: EquipmentSlot;
  item_id: string;
  match_score: number;
  rationale: string;
}

export interface Gap {
  trip_id: string;
  capability_needed: EquipmentSlot;
  recommendation: Recommendation;
  reasoning: string;
  /** Which leg a buy_en_route item should be bought on. Not all en-route legs are equal. */
  sourcing_window?: string;
  /** How many units short. Carried on the record, not parsed back out of the prose. */
  shortfall: number;
  /** How many the requirement asked for. */
  required: number;
}

export interface Decision {
  decision_id: string;
  subject: string;
  choice: string;
  reasoning: string;
  decided_at: string;
  /**
   * The machine-readable half. Free text records what was decided for a person
   * to read; this is what L4 can act on.
   *
   * Without it a decision is inert: the traveller confirmed a washer/dryer, L5
   * recorded it faithfully, and the arithmetic never saw it -- which makes
   * "decisions replay into L4" untrue.
   *
   * Every target outranks the rule L4 would otherwise apply. A person who
   * phoned the accommodation beats an inference from a booking page, and a
   * person who has decided to rent beats a disposition table.
   */
  resolves?: DecisionResolution;
}

/**
 * What a decision settles, by what it points at.
 *
 * Three targets because there are three kinds of thing L4 works out and a
 * traveller can overrule: a fact about a leg, what to do about a gap, and which
 * of their own things answers a requirement.
 */
export type DecisionResolution =
  | {
      target: 'leg_field';
      /** The only leg field so far. Sizing depends on it, so it has to be readable. */
      field: 'laundry_access';
      leg_id: string;
      value: LaundryAccess;
    }
  | {
      /** Overrides the disposition L4 computed for a capability that is short. */
      target: 'gap_disposition';
      capability_needed: EquipmentSlot;
      recommendation: Recommendation;
      /** Which leg to source it on, where that is part of the decision. */
      sourcing_window?: string;
    }
  | {
      /**
       * Which owned item answers a slot. `item_id: null` means the traveller
       * has decided the slot stays unfilled -- a real answer, and one the
       * matcher would never reach on its own.
       */
      target: 'slot_assignment';
      capability_needed: EquipmentSlot;
      item_id: string | null;
    }
  | {
      /**
       * The wardrobe file changed under the plan. `specs/wardrobe.json` is the
       * baseline; this is the correction, the same way a leg_field decision
       * corrects research. Someone who bought a jacket last week owns a jacket,
       * whatever the file says.
       */
      target: 'inventory_update';
      item_id: string;
      action: 'acquired' | 'no_longer_available' | 'quantity_changed';
      /** Required for `quantity_changed`; defaults to 1 for `acquired`. */
      quantity?: number;
      reasoning: string;
      /**
       * Required when `acquired` names an item_id the wardrobe does not have.
       * An item nobody can weigh and that answers no slot is not an item the
       * plan can use, so the handler refuses it rather than storing a stub.
       */
      attributes?: {
        name: string;
        category: string;
        weight_grams: number;
        criticality: Criticality;
        replaceable_locally: LocalAvailability;
        rentable_locally: LocalAvailability;
        satisfies: EquipmentSlot[];
        wash_before_reuse?: boolean;
        contingency?: boolean;
      };
    };

export interface Question {
  question_id: string;
  asked: string;
  /**
   * `open` is raised by the traveller rather than asked by the agent: something
   * they volunteered that maps to no decision target. It exists so an
   * unclassifiable statement is visible rather than dropped -- "silently
   * ignored but classified" is still silently ignored. `npm run data:snow`
   * also raises one (written_by data:snow-exposure) when the warehouse finds a
   * need no capability slot expresses, instead of a slot being invented.
   */
  status: 'deferred' | 'declined' | 'answered' | 'open';
  answer?: string;
  asked_at: string;
}

// ---------------------------------------------------------------------------
// Run bookkeeping. Written by whoever is driving the pipeline, never by a stage.
// ---------------------------------------------------------------------------

export type RunStage = 'L1' | 'L2' | 'L3' | 'L4' | 'L5' | 'L6';

/** A question put to the traveller that nobody has answered yet. */
export interface PendingQuestion {
  question_id: string;
  question: string;
  finding: string;
  what_it_changes: string;
  options?: string[];
  deferrable: boolean;
  asked_at: string;
}

/**
 * Where a web-driven run has got to. It is in trip state so that a browser
 * polling the state sees it, and a refresh mid-run loses nothing.
 *
 * Not a planning input. No stage reads it, and it says nothing about the trip.
 */
export interface RunState {
  /**
   * Every state is terminal or recoverable, and the page says which.
   *
   * `queued`: submitted, waiting for the run slot.
   * `parked`: it asked something nobody answered in time, so it gave the slot
   *   back. Not a failure -- state is on disk, the question is still pending,
   *   and an answer re-queues it.
   * `abandoned`: it passed its wall-clock limit and was stopped. Over, and not
   *   coming back, but nothing went wrong -- which is why it is not `failed`.
   * `failed`: something went wrong, and `error` says what.
   *
   * These are distinct because the page has to tell the person something true,
   * and "it is paused and waiting for you" and "it ran out of time" and "it
   * broke" are three different things to be told. Collapsing them is how a
   * parked run came to be described as a server crash.
   */
  status:
    | 'queued'
    | 'running'
    | 'awaiting_answer'
    | 'parked'
    | 'abandoned'
    | 'done'
    | 'failed';
  /** The stage in progress. Null before L1 starts and once the run has ended. */
  stage: RunStage | null;
  pending: PendingQuestion | null;
  started_at: string;
  updated_at: string;
  error?: string;
  /**
   * What the person should be told about the status, in their words rather than
   * ours: their place in the queue, why it parked, why it will not resume.
   */
  note?: string;
  /**
   * The description the run was started from.
   *
   * Bookkeeping like the rest of this record, and here so a run that is resumed
   * after a park or a restart has the text without the request that carried it.
   * L1 short-circuits on an existing itinerary, but a run parked before L1
   * finished has no itinerary to short-circuit on.
   */
  trip_text?: string;
  /**
   * Set when the run's spend envelope cut a stage short, naming which.
   *
   * A plan produced this way is not the plan the trip would have had with money
   * left, and nothing about the plan itself says so -- a research pass that
   * stopped early and one that finished look the same. Whoever renders it has
   * to lead with this.
   */
  truncated?: string;
  /** What L5 said at the end, in its own words. */
  narrative?: string;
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
  /** What is owned and assigned. What would go in the bag if they left today. */
  carried_grams: number;
  /**
   * Carried plus everything the gap list says to acquire. This is the number
   * the capacity check runs against, because a plan is only within capacity if
   * the finished plan is. Reporting carried alone told the France fixture it had
   * 1.3kg to spare on a plan that needed 22kg.
   */
  projected_grams: number;
  /** Gap items with no comparable owned item to price by weight. */
  unweighed_gap_items: number;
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
  /**
   * What the stage cost and how hard it worked. Absent on a stage that makes
   * no model call — L4 is deterministic, and recording a zero for it would
   * make it indistinguishable from a stage that failed to do anything.
   */
  telemetry?: StageMetrics;
  /**
   * One row per model call, for a stage that makes more than one. Only L2
   * does. A stage total would average away the single leg that spent two
   * dollars and recorded nothing.
   */
  calls?: CallTelemetry[];
}

// ---------------------------------------------------------------------------
// Telemetry. Recording only: what ran, how long, what it cost.
//
// Written by whoever drives the run, never by a stage — the same rule as
// RunState. It says nothing about the trip, so no stage reads it, and L6 must
// never be offered it as something to drop: a re-plan that erased the record
// of what ran would destroy the only evidence of why the plan looks as it does.
// ---------------------------------------------------------------------------

/** What one stage's model call cost. Collected by the stage, recorded by the driver. */
export interface StageMetrics {
  cost_usd: number;
  tool_calls: number;
  /** Turns the call actually used. */
  turns: number;
  /**
   * The cap it was running against. The pair is the point: 23 of 24 is a stage
   * about to start failing, and 23 on its own is just a number.
   */
  max_turns: number;
  /** Model-reported wall time for the call, inside the stage's own duration. */
  api_duration_ms?: number;
  /**
   * Longest silence the liveness guard saw, excluding time paused for a
   * person. Recorded so the 300s threshold can be judged against what calls
   * actually do rather than left as a guess.
   */
  max_gap_ms?: number;
}

/** One L2 call: a single leg on a single branch. */
export interface CallTelemetry {
  leg_id: string;
  branch: string;
  duration_ms: number;
  /**
   * Summed model-request time. NOT a share of duration_ms -- measured at
   * 192.3s against 176.0s of wall clock on one call, because it adds up
   * overlapping requests. Use web_calls to ask how much of a call was search.
   */
  api_duration_ms: number;
  /** WebSearch and WebFetch invocations. What research actually spends turns on. */
  web_calls: number;
  cost_usd: number;
  turns: number;
  max_turns: number;
  /** Findings recorded and batches accepted. Zero of either is the tell. */
  findings: number;
  batches: number;
  batches_rejected: number;
  /**
   * How many times the call was issued. The pool does not retry today, so this
   * is 1 on every row; it exists so that adding retry later does not also mean
   * changing the record shape and orphaning every run already on disk.
   */
  attempts: number;
  /** Present only when the call threw. The message, trimmed. */
  failed?: string;
}

export interface StageTelemetry {
  stage: string;
  started_at: string;
  duration_ms: number;
  cost_usd: number;
  tool_calls: number;
  turns: number;
  /** Null for a stage that makes no model call, so it has no cap to be near. */
  max_turns: number | null;
  /** Longest silence the liveness guard saw. See StageMetrics.max_gap_ms. */
  max_gap_ms?: number;
  /**
   * Model-reported API time. The gap between this and duration_ms is time the
   * stage spent outside the model -- for L2 that is web search, which is the
   * whole question when asking why research is slow. Captured by every stage
   * from the start and then dropped here, which made that question
   * unanswerable from the record.
   */
  api_duration_ms?: number;
  stubbed: boolean;
  /**
   * True when the stage runs a model. This is what separates L4's honest zero
   * from a stage that cost nothing because it did nothing.
   */
  model: boolean;
  /** L2 only: one row per leg per branch. */
  calls?: CallTelemetry[];
  /** Present when the stage threw. The run is still recorded. */
  failed?: string;
}

/**
 * One run. Keyed by its start timestamp, appended and never rewritten, so two
 * runs of the same trip can be compared rather than the later one replacing
 * what the earlier one showed.
 */
export interface RunTelemetry {
  run_id: string;
  trip_id: string;
  /** How the run was launched: the pipeline, a resume, a single leg. */
  entrypoint: string;
  started_at: string;
  finished_at: string;
  duration_ms: number;
  cost_usd: number;
  /** The trip description this run was planning, when one was read from disk. */
  fixture: string | null;
  /** HEAD at the time, so two runs differ by code as well as by clock. */
  git_commit: string | null;
  /** Legs on the trip when the run finished. A change between runs is worth seeing. */
  leg_count: number | null;
  /**
   * True when the run did not build its own itinerary — a resume, or a
   * pipeline run over a trip L1 short-circuited because META already existed.
   *
   * Recorded so a warm run is never compared against a cold one. The wall
   * clock of a run that skipped L1 and the wall clock of a run that did not
   * are different measurements, and the only thing distinguishing them
   * afterwards is this flag.
   *
   * Derived from the stages rather than set by the caller, so it cannot be
   * forgotten. Optional because records written before it existed have to
   * keep reading; the report infers it for those.
   */
  warm?: boolean;
  stages: StageTelemetry[];
}
