/**
 * Zod schemas for every model-produced payload.
 *
 * Shape only. Anything needing knowledge of the itinerary — day coverage, date
 * alignment, whether a finding contradicts what L1 declared — is a handler
 * check against the store, not a schema rule. See src/tools/.
 *
 * If a prompt's output contract changes, this file changes in the same commit.
 */

import { z } from 'zod';
import {
  ACTIVITY_TYPES,
  BASES,
  CARRY_MODES,
  CLIMATE_BANDS,
  CRITICALITY,
  DAILY_LOADS,
  DECLARED_LAUNDRY_ACCESS,
  EQUIPMENT_SLOTS,
  ELEVATION_BANDS,
  EXPOSURES,
  LAUNDRY_ACCESS,
  LOCAL_AVAILABILITY,
  NECESSITY,
  PATTERNS,
  RECOMMENDATIONS,
  RESEARCH_SOURCES,
} from './types.js';

const isoDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'must be an ISO date, YYYY-MM-DD');

const confidence = z.number().min(0).max(1);

export const scopeFlagSchema = z.object({
  capability: z.string().min(1),
  reason: z.string().min(1),
  recommendation: z.string().min(1),
});

export const travellerSchema = z.object({
  nationality: z.string().min(1),
  residence: z.string().min(1),
  plug_standard_home: z.string().min(1),
  ski_level_at_departure: z.string().optional(),
  ski_level_target: z.string().optional(),
  french_level_at_departure: z.string().optional(),
  french_level_target: z.string().optional(),
});

export const workSchema = z.object({
  mode: z.enum(['remote', 'onsite', 'none']),
  home_timezone: z.string(),
  trip_timezone: z.string(),
  offset_hours: z.number(),
  required_hours_local: z.string(),
  work_legs: z.array(z.string()),
  video_calls: z.boolean(),
  days_off: z.array(isoDate),
  hard_requirements: z.array(z.string()),
});

export const entrySchema = z.object({
  regime: z.string(),
  allowance: z.string(),
  days_used_this_trip: z.number().int().nonnegative(),
  visa_required: z.boolean(),
  passport_validity_required: z.string(),
  authorisations: z.array(
    z.object({ name: z.string(), status: z.string(), note: z.string().optional() }),
  ),
});

export const tripSchema = z.object({
  trip_id: z.string().min(1),
  name: z.string().min(1),
  start_date: isoDate,
  duration_days: z.number().int().positive(),
  party_size: z.number().int().positive(),
  bag_capacity_grams: z.number().int().positive(),
  pattern: z.enum(PATTERNS),
  laundry_preference: z.string(),
  rental_openness: z.string(),
  traveller: travellerSchema,
  work: workSchema,
  entry: entrySchema,
  scopeFlags: z.array(scopeFlagSchema),
});

export const legSchema = z.object({
  leg_id: z.string().min(1),
  trip_id: z.string().min(1),
  location: z.string().min(1),
  start_date: isoDate,
  duration_days: z.number().int().positive(),
  role: z.string(),
  accommodation: z.string(),
  climate_band: z.enum(CLIMATE_BANDS),
  // L1 declares possible or none only. Confirming a machine exists is L2.1's
  // job, and a leg key is write-once, so a wrong value here is permanent.
  laundry_access: z.enum(DECLARED_LAUNDRY_ACCESS, {
    error: 'must be "possible" or "none". L1 cannot confirm laundry; "frequent" and "occasional" are findings for L2.1. Anything the description does not assert outright is "possible".',
  }),
  carry_mode: z.enum(CARRY_MODES),
  // Closed vocabulary, shared with L3 output so netting can compare members.
  equipment_provided_on_site: z.array(z.enum(EQUIPMENT_SLOTS)),
  daily_load: z.enum(DAILY_LOADS),
});

export const daySchema = z.object({
  day_id: z.string().min(1),
  leg_id: z.string().min(1),
  date: isoDate,
  // A list, never one value. A weekday on a study leg is study + city, often
  // with social_evening; collapsing it drops requirements users notice.
  activity_type: z.array(z.enum(ACTIVITY_TYPES)).min(1, 'activity_type must have at least one value'),
  elevation_band: z.enum(ELEVATION_BANDS),
  exposure: z.enum(EXPOSURES),
  notes: z.string().optional(),
});

export const itinerarySchema = z.object({
  trip: tripSchema,
  legs: z.array(legSchema).min(1),
  days: z.array(daySchema).min(1),
});

export const researchFindingSchema = z.object({
  leg_id: z.string().min(1),
  day_id: z.string().nullable(),
  topic: z.string().min(1),
  finding: z.string().min(1),
  source: z.enum(RESEARCH_SOURCES),
  as_of: isoDate,
  confidence,
  provenance: z.string().min(1),
  conflicts_with: z.array(z.string()).optional(),
  resolves: z
    .object({ field: z.literal('laundry_access'), value: z.enum(LAUNDRY_ACCESS) })
    .optional(),
});

export const researchBatchSchema = z.object({
  leg_id: z.string().min(1),
  topic: z.string().min(1),
  as_of: isoDate,
  findings: z.array(researchFindingSchema).min(1),
});

export const profileEntrySchema = z.object({
  day_id: z.string().min(1),
  capability_needed: z.enum(EQUIPMENT_SLOTS),
  necessity: z.enum(NECESSITY),
  rationale: z.string().min(1),
  confidence,
});

export const profileSchema = z.object({
  entries: z.array(profileEntrySchema).min(1),
});

export const requirementSchema = z.object({
  trip_id: z.string().min(1),
  slot_role: z.enum(EQUIPMENT_SLOTS).optional(),
  item_id: z.string().optional(),
  qty_required: z.number().int().positive(),
  basis: z.enum(BASES),
  longest_dry_run_days: z.number().int().positive().optional(),
  rationale: z.string().min(1),
  confidence,
});

export const gapSchema = z.object({
  trip_id: z.string().min(1),
  capability_needed: z.enum(EQUIPMENT_SLOTS),
  recommendation: z.enum(RECOMMENDATIONS),
  reasoning: z.string().min(1),
  sourcing_window: z.string().optional(),
  shortfall: z.number().int().positive(),
  required: z.number().int().positive(),
});

export const itemSchema = z.object({
  item_id: z.string().min(1),
  name: z.string().min(1),
  category: z.string().min(1),
  weight_grams: z.number().nonnegative(),
  consumable: z.boolean().optional(),
  wash_before_reuse: z.boolean().optional(),
  criticality: z.enum(CRITICALITY),
  owned: z.boolean().optional(),
  quantity_owned: z.number().int().nonnegative(),
  replaceable_locally: z.enum(LOCAL_AVAILABILITY),
  // Required, not optional. Optional means rent-before-buy silently does not
  // apply, which is the same failure mode as a vocabulary mismatch.
  rentable_locally: z.enum(LOCAL_AVAILABILITY),
  contingency: z.boolean().optional(),
  condition_note: z.string().optional(),
  notes: z.string().optional(),
  satisfies: z.array(z.enum(EQUIPMENT_SLOTS)).default([]),
});

export const wardrobeSchema = z.object({
  _note: z.string().optional(),
  items: z.array(itemSchema).min(1),
});

export const decisionSchema = z.object({
  decision_id: z.string().min(1),
  subject: z.string().min(1),
  choice: z.string().min(1),
  reasoning: z.string().min(1, 'a decision without reasoning cannot be re-litigated or replayed'),
  // Set this whenever the decision settles something the arithmetic depends on.
  // Prose alone is inert: L4 cannot read "there is a washer in the unit".
  resolves: z
    .discriminatedUnion('target', [
      z.object({
        target: z.literal('leg_field'),
        field: z.literal('laundry_access'),
        leg_id: z.string().min(1),
        value: z.enum(LAUNDRY_ACCESS),
      }),
      z.object({
        target: z.literal('gap_disposition'),
        capability_needed: z.enum(EQUIPMENT_SLOTS),
        recommendation: z.enum(RECOMMENDATIONS),
        sourcing_window: z.string().min(1).optional(),
      }),
      z.object({
        target: z.literal('slot_assignment'),
        capability_needed: z.enum(EQUIPMENT_SLOTS),
        // null is deliberate: the traveller decided it stays unfilled.
        item_id: z.string().min(1).nullable(),
      }),
      z.object({
        target: z.literal('inventory_update'),
        item_id: z.string().min(1),
        action: z.enum(['acquired', 'no_longer_available', 'quantity_changed']),
        quantity: z.number().int().nonnegative().optional(),
        reasoning: z.string().min(1),
        // Only needed when acquiring something the wardrobe has never heard of.
        // The handler checks that, because only it can see the wardrobe.
        attributes: z
          .object({
            name: z.string().min(1),
            category: z.string().min(1),
            weight_grams: z.number().nonnegative(),
            criticality: z.enum(CRITICALITY),
            replaceable_locally: z.enum(LOCAL_AVAILABILITY),
            rentable_locally: z.enum(LOCAL_AVAILABILITY),
            satisfies: z.array(z.enum(EQUIPMENT_SLOTS)).min(1),
            wash_before_reuse: z.boolean().optional(),
            contingency: z.boolean().optional(),
          })
          .optional(),
      }),
    ])
    .optional(),
});

export const openStatementSchema = z.object({
  question_id: z.string().min(1),
  /** What the traveller said, in their words. */
  statement: z.string().min(1),
  /** Why it maps to no decision target. Says what would be needed to act on it. */
  why_unclassified: z.string().min(1, 'say what would be needed to act on this, not just that it does not fit'),
});

export const askUserSchema = z.object({
  question_id: z.string().min(1),
  // One at a time. Never batched.
  question: z.string().min(1),
  finding: z.string().min(1, 'lead with the finding, then the question'),
  what_it_changes: z.string().min(1, 'show the user what their answer will change'),
  options: z.array(z.string()).optional(),
  deferrable: z.boolean().default(true),
});

// ---------------------------------------------------------------------------
// Tool-facing shapes
// ---------------------------------------------------------------------------

/**
 * The shape a tool *declares* is not the schema its handler *enforces*.
 *
 * The MCP server validates tool input against the declared shape before the
 * handler ever runs, and its rejection is a raw Zod dump: ten kilobytes of
 * serialised schema internals for one empty `legs` array, with none of the
 * collapsing compactIssue() does for the 57-member slot vocabulary. That is not
 * a repair instruction, which is the one thing a handler error has to be.
 *
 * L1 read one of those dumps, concluded the trip_id was burned, forked it, and
 * deadlocked. So validation belongs in the handler, where the error text is
 * written for a model to act on.
 *
 * `.catch()` makes a schema unable to fail: the raw value passes straight
 * through and the handler's strict parse produces the error. The generated JSON
 * Schema is the inner schema's, unchanged, so the model still sees the full
 * contract — the enums, the item shapes, the required keys. Only the rejecting
 * authority moves.
 */
function lenient<T extends z.ZodType>(schema: T) {
  // Converting to JSON Schema, Zod calls the catch function with no argument
  // and writes what it returns as the field's `default`, over the inner one.
  // So with no context it must return what the inner schema makes of an absent
  // key: `.default(true)` stays `default: true`, anything else stays unset.
  // If it throws instead -- `({ value }) => value` did -- the shape cannot be
  // converted, and the SDK's MCP server lists no tools without reporting it.
  // Every stage lost every tool that way. tests/tool-shapes.test.ts holds this.
  const absent = schema.safeParse(undefined);
  const whenAbsent = absent.success ? absent.data : undefined;
  return schema.catch((ctx) => (ctx ? ctx.value : whenAbsent) as z.output<T>);
}

/** Every value of an object schema's shape made non-rejecting. */
function toolShape<T extends z.ZodObject<z.ZodRawShape>>(schema: T) {
  return Object.fromEntries(
    Object.entries(schema.shape).map(([k, v]) => [k, lenient(v as z.ZodType)]),
  ) as unknown as { [K in keyof T['shape']]: z.ZodCatch<T['shape'][K]> };
}

export const itineraryToolShape = toolShape(itinerarySchema);
export const researchBatchToolShape = toolShape(researchBatchSchema);
export const profileToolShape = toolShape(profileSchema);
export const askUserToolShape = toolShape(askUserSchema);
export const decisionToolShape = toolShape(decisionSchema);
export const openStatementToolShape = toolShape(openStatementSchema);
