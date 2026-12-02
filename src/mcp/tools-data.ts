/**
 * Tools over the warehouse. Each opens it read-only for the call.
 */

import { skiLegData } from '../data/trip-data.js';
import { legResearch, openTrip } from '../data/trips.js';
import { renderCard } from '../data/cards.js';
import { SOURCES } from '../data/sources.js';
import { query } from '../data/warehouse.js';
import { tripSnowExposure } from '../data/snow/load.js';
import { readinessFor } from '../data/readiness.js';
import { SNOW_TOPIC, SNOW_WRITER } from '../data/snow/findings.js';
import { ToolError, requireString, requireTripId, optionalString, withWarehouse, type McpContext } from './context.js';

type Args = Record<string, unknown>;

export async function getConditions(ctx: McpContext, args: Args) {
  const id = requireTripId(ctx, args);
  const legId = requireString(args, 'legId', 'Call get_itinerary for the leg ids; conditions exist for ski legs only.');
  const trip = openTrip(id, ctx.stateDir);
  if (!trip.legs.some((l) => l.leg_id === legId)) {
    throw new ToolError(`Leg "${legId}" is not on trip "${id}". Legs: ${trip.legs.map((l) => l.leg_id).join(', ')}`);
  }
  return withWarehouse(ctx, async (wh) => {
    const legs = await skiLegData(wh.conn, id, ctx.stateDir);
    const leg = legs.find((l) => l.leg_id === legId);
    if (!leg) {
      throw new ToolError(`Leg "${legId}" has no lift-served ski day, so there is no resort to look up. Ski legs on this trip: ${legs.map((l) => l.leg_id).join(', ') || 'none'}`);
    }
    const research = legResearch(trip, legId, 'conditions:').map((r) => ({
      key: r.key, topic: r.topic, as_of: r.as_of,
      findings: r.findings.map((f) => ({ day_id: f.day_id, finding: f.finding, confidence: f.confidence, source: f.source })),
    }));
    return {
      trip_id: id,
      leg_id: legId,
      location: leg.location,
      months: leg.months,
      resort_match: leg.match,
      dataset: leg.facts,
      research,
      comparisons: leg.conditions?.comparisons ?? [],
      disagreements: leg.conditions?.disagreements ?? [],
      not_comparable: leg.conditions?.not_comparable ?? [],
      warnings: leg.match.status === 'unresolved'
        ? ['No resort matched, so there are no dataset values for this leg. The candidates are listed under resort_match.']
        : leg.conditions?.warnings ?? [],
      notes: [
        'Snow cover is 2022 only, by month, for the resort\'s 0.25 degree grid cell. A month with cover_basis = absent_treated_as_zero was missing from the source and counted as 0%.',
        'Daily snowfall exists for four North American resorts, 2009 to 2017.',
        'Research is shown as recorded and is never changed by this comparison.',
        'A comparison is not_comparable when research only states a different quantity from the dataset field (e.g. village elevation against the ski area\'s lowest lift); its why names both. agree and disagree are only for like-for-like values.',
      ],
    };
  });
}

export async function getDataQuality(ctx: McpContext, args: Args) {
  const source = optionalString(args, 'source');
  const wanted = source ? SOURCES.filter((s) => s.source === source) : SOURCES;
  if (source && wanted.length === 0) {
    throw new ToolError(`No source "${source}". Sources: ${SOURCES.map((s) => s.source).join(', ')}`);
  }
  return withWarehouse(ctx, async (wh) => {
    const out = [];
    for (const s of wanted) {
      out.push({
        source: s.source,
        license: s.license,
        local_only: s.local_only,
        quarantine_counts: await query(wh.conn,
          'SELECT rule, action, rows FROM gold.data_quality_summary WHERE source = ? ORDER BY rule', [s.source]),
        quarantine_examples: await query(wh.conn,
          `SELECT rule, source_file, row_number, column_name, raw_value, action, detail
           FROM gold.quarantine WHERE source = ? QUALIFY row_number() OVER (PARTITION BY rule ORDER BY row_number) <= 3
           ORDER BY rule, row_number`, [s.source]),
        card: await renderCard(wh.conn, s),
      });
    }
    return { sources: out };
  });
}

export async function getSnowExposure(ctx: McpContext, args: Args) {
  const id = requireTripId(ctx, args);
  const legId = requireString(args, 'legId', 'Call list_trips for the ski legs of each trip.');
  const trip = openTrip(id, ctx.stateDir);
  if (!trip.legs.some((l) => l.leg_id === legId)) {
    throw new ToolError(`Leg "${legId}" is not on trip "${id}". Legs: ${trip.legs.map((l) => l.leg_id).join(', ')}`);
  }
  return withWarehouse(ctx, async (wh) => {
    const legs = await tripSnowExposure(wh.conn, id, ctx.stateDir);
    const leg = legs.find((l) => l.exposure.leg_id === legId);
    if (!leg) {
      throw new ToolError(`Leg "${legId}" has no lift-served ski day, so there is no snow exposure to compute. Ski legs: ${legs.map((l) => l.exposure.leg_id).join(', ') || 'none'}`);
    }
    const onFile = legResearch(trip, legId, SNOW_TOPIC).filter((r) => r.written_by === SNOW_WRITER);
    const e = leg.exposure;
    return {
      trip_id: id,
      leg_id: legId,
      resort: e.resort,
      village_m: e.village_m,
      snow_line: e.months.map((m) => ({
        month: m.month, snow_line_m: m.snow_line_m, bound: m.bound, method: m.method,
        estimated: m.method === 'cover_estimate', confidence: m.confidence, basis: m.basis,
        village_vs_line: m.village_vs_line, days: m.day_ids,
      })),
      no_finding_because: e.no_result,
      days: e.days,
      affected_days: e.days.filter((d) => d.on_snow === 'yes' || d.on_snow === 'likely').map((d) => d.day_id),
      conflicts_with: leg.conflicts,
      findings_on_file: onFile.map((r) => ({ key: r.key, as_of: r.as_of, written_by: r.written_by })),
      open_questions: trip.store.keys(`TRIP#${id}#QUESTION`)
        .map((k) => trip.store.all().find((r) => r.key === k)!)
        .filter((r) => r.written_by === SNOW_WRITER && r.key.endsWith(`#snow-underfoot-${legId}`))
        .map((r) => ({ key: r.key, asked: (r.value as { asked: string }).asked, status: (r.value as { status: string }).status })),
      sources: [
        { file: 'kaggle/resorts/resorts.csv', sha256: leg.hashes.resorts_csv, license: 'CC BY 4.0' },
        { file: 'kaggle/resorts/snow.csv', sha256: leg.hashes.snow_csv, license: 'CC BY 4.0' },
        ...(leg.hashes.snowfall_csv ? [{ ...leg.hashes.snowfall_csv, license: 'Unknown, local use only' }] : []),
      ],
      note: 'Computed from gold on every call by the same function npm run data:snow writes findings from. findings_on_file is what L3 has read.',
    };
  });
}

/** The trip page's "Ready to go?" answer and the checklist export, as data: one function behind all three. */
export async function getReadiness(ctx: McpContext, args: Args) {
  const id = requireTripId(ctx, args);
  return readinessFor(id, ctx.stateDir, ctx.warehouseFile);
}
