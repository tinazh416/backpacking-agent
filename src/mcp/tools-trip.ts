/**
 * Tools over trip state. Each opens the trip read-only; none can write.
 */

import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { TripStore } from '../store/store.js';
import { classify, matchKey, metaKey } from '../store/keys.js';
import type { Decision, Gap, Requirement, Trip } from '../types.js';
import { legResearch, openTrip, skiLegs } from '../data/trips.js';
import { computeCoverage, summarizeCoverage } from '../data/coverage.js';
import { ToolError, optionalString, requireString, requireTripId, type McpContext } from './context.js';

type Args = Record<string, unknown>;

export function listTrips(ctx: McpContext) {
  const ids = readdirSync(ctx.stateDir).filter((f) => f.endsWith('.json')).map((f) => f.slice(0, -5)).sort();
  return ids.map((id) => {
    const trip = openTrip(id, ctx.stateDir);
    const meta = trip.store.get<Trip>(metaKey(id));
    return {
      trip_id: id,
      name: meta?.name ?? null,
      start_date: meta?.start_date ?? null,
      duration_days: meta?.duration_days ?? null,
      legs: trip.legs.length,
      ski_legs: skiLegs(trip).map((l) => l.leg_id),
      has_plan: trip.store.has(matchKey(id)),
    };
  });
}

export function getItinerary(ctx: McpContext, args: Args) {
  const id = requireTripId(ctx, args);
  const trip = openTrip(id, ctx.stateDir);
  const meta = trip.store.get<Trip>(metaKey(id));
  if (!meta) throw new ToolError(`Trip "${id}" has no META record: L1 has not written an itinerary for it yet.`);
  return {
    trip: meta,
    legs: [...trip.legs].sort((a, b) => a.start_date.localeCompare(b.start_date)),
    days: [...trip.days].sort((a, b) => a.date.localeCompare(b.date)),
  };
}

export function getGaps(ctx: McpContext, args: Args) {
  const id = requireTripId(ctx, args);
  const store = new TripStore(id, ctx.stateDir, true);
  const rec = store.all().find((r) => r.key === matchKey(id));
  if (!rec) throw new ToolError(`Trip "${id}" has no MATCH record: L4 has not run, so there is no gap list yet.`);
  const match = rec.value as { gaps: Gap[] };
  const requirements = store.list<Requirement>(`TRIP#${id}#REQUIREMENT`);
  const decisions = store.list<Decision>(`TRIP#${id}#DECISION`);
  return {
    written_by: rec.written_by,
    written_at: rec.written_at,
    gaps: match.gaps.map((g) => {
      const req = requirements.find((r) => r.slot_role === g.capability_needed);
      const decided = decisions.filter((d) =>
        d.resolves && 'capability_needed' in d.resolves && d.resolves.capability_needed === g.capability_needed);
      return {
        capability_needed: g.capability_needed,
        disposition: g.recommendation,
        reasoning: g.reasoning,
        sourcing_window: g.sourcing_window ?? null,
        required: g.required,
        shortfall: g.shortfall,
        basis: req?.basis ?? null,
        basis_rationale: req?.rationale ?? null,
        longest_dry_run_days: req?.longest_dry_run_days ?? null,
        confidence: req?.confidence ?? null,
        low_confidence: req?.basis === 'stated-default',
        decisions: decided.map((d) => ({ decision_id: d.decision_id, choice: d.choice, resolves: d.resolves })),
      };
    }),
  };
}

export function getCoverage(ctx: McpContext, args: Args) {
  const id = requireTripId(ctx, args);
  const slot = optionalString(args, 'slot');
  const dayId = optionalString(args, 'dayId');
  const cov = computeCoverage(openTrip(id, ctx.stateDir));
  if (slot && !cov.slots.some((s) => s.slot === slot)) {
    throw new ToolError(`Slot "${slot}" has no coverage on this trip. Slots with coverage: ${cov.slots.map((s) => s.slot).join(', ')}`);
  }
  if (dayId && !cov.days.some((d) => d.day_id === dayId)) {
    throw new ToolError(`Day "${dayId}" is not on this trip. Days run ${cov.days[0]?.day_id} to ${cov.days.at(-1)?.day_id}.`);
  }
  if (slot || dayId) {
    return { trip_id: id, missing: cov.missing, anomalies: cov.anomalies,
      cells: cov.cells.filter((c) => (!slot || c.slot === slot) && (!dayId || c.day_id === dayId)) };
  }
  // The whole grid, compact: per slot, the status on each day that needs it.
  return {
    trip_id: id,
    days: cov.days,
    missing: cov.missing,
    anomalies: cov.anomalies,
    note: 'Pass slot and/or dayId for each cell\'s rationale, confidence and which stage wrote it.',
    missing_summary: summarizeCoverage(cov),
    slots: cov.slots.map((s) => {
      const cells = cov.cells.filter((c) => c.slot === s.slot);
      return {
        slot: s.slot,
        label: s.label,
        items: [...new Set(cells.flatMap((c) => c.items.map((i) => i.item_id)))],
        shortfall: cells.find((c) => c.shortfall !== null)?.shortfall ?? null,
        recommendation: cells.find((c) => c.recommendation)?.recommendation ?? null,
        days: Object.fromEntries(cells.map((c) => [c.day_id, c.low_confidence ? `${c.status} (low confidence)` : c.status])),
      };
    }),
  };
}

export function getResearch(ctx: McpContext, args: Args) {
  const id = requireTripId(ctx, args);
  const legId = optionalString(args, 'legId');
  const topic = optionalString(args, 'topic');
  const trip = openTrip(id, ctx.stateDir);
  if (legId && !trip.legs.some((l) => l.leg_id === legId)) {
    throw new ToolError(`Leg "${legId}" is not on trip "${id}". Legs: ${trip.legs.map((l) => l.leg_id).join(', ')}`);
  }
  const legs = legId ? [legId] : trip.legs.map((l) => l.leg_id);
  const records = legs.flatMap((l) => legResearch(trip, l))
    .filter((r) => !topic || r.topic === topic || r.topic.startsWith(`${topic}:`))
    .sort((a, b) => b.as_of.localeCompare(a.as_of) || a.leg_id.localeCompare(b.leg_id) || a.topic.localeCompare(b.topic));

  if (!legId && !topic) {
    // Every finding on a long trip is hundreds of kilobytes. Index first.
    const index = new Map<string, { leg_id: string; topic: string; as_of: string[]; findings: number }>();
    for (const r of records) {
      const k = `${r.leg_id} ${r.topic}`;
      const e = index.get(k) ?? { leg_id: r.leg_id, topic: r.topic, as_of: [], findings: 0 };
      e.as_of.push(r.as_of);
      e.findings += r.findings.length;
      index.set(k, e);
    }
    return { trip_id: id, note: 'Index only. Pass legId and/or topic (e.g. "conditions" or "logistics:laundry") for the findings.', index: [...index.values()] };
  }
  if (records.length === 0) {
    const topics = [...new Set(legs.flatMap((l) => legResearch(trip, l)).map((r) => r.topic))].sort();
    throw new ToolError(`No research${legId ? ` for leg ${legId}` : ''}${topic ? ` under topic "${topic}"` : ''}. Topics present: ${topics.join(', ') || 'none'}`);
  }
  return {
    trip_id: id,
    order: 'newest as_of first; older records are still listed, never replaced',
    records: records.map((r) => ({
      key: r.key, leg_id: r.leg_id, topic: r.topic, as_of: r.as_of, written_by: r.written_by,
      findings: r.findings.map((f) => ({
        day_id: f.day_id, finding: f.finding, source: f.source, as_of: f.as_of,
        confidence: f.confidence, provenance: f.provenance, conflicts_with: f.conflicts_with ?? [],
      })),
    })),
  };
}

export function getLineage(ctx: McpContext, args: Args) {
  const key = requireString(args, 'key',
    'Pass a trip-state key such as "TRIP#trip-mount-baker#MATCH", or a warehouse table such as "gold.dim_resort".');
  if (/^(silver|gold)\.\w+$/.test(key)) return warehouseLineage(ctx, key);
  const m = /^TRIP#([^#]+)#/.exec(key);
  if (!m) throw new ToolError(`"${key}" is neither a trip-state key (TRIP#<tripId>#...) nor a warehouse table (gold.<table> or silver.<table>).`);
  const id = requireTripId(ctx, { tripId: m[1] });
  const store = new TripStore(id, ctx.stateDir, true);
  const rec = store.all().find((r) => r.key === key);
  if (!rec) {
    const kinds = [...new Set(store.keys().map((k) => k.split('#').slice(0, 3).join('#')))];
    throw new ToolError(`No record "${key}" in trip "${id}". Keys on this trip begin: ${kinds.join(', ')}`);
  }
  return { key, written_by: rec.written_by, written_at: rec.written_at, lifecycle: classify(key) };
}

function warehouseLineage(ctx: McpContext, table: string) {
  const [schema, name] = table.split('.');
  const dir = join(ctx.sqlDir, schema);
  const file = readdirSync(dir).filter((f) => f.endsWith('.sql'))
    .find((f) => new RegExp(`CREATE TABLE ${schema}\\.${name}\\b`).test(readFileSync(join(dir, f), 'utf8')));
  if (!file) throw new ToolError(`No SQL file in sql/${schema}/ creates ${table}.`);
  const sql = readFileSync(join(dir, file), 'utf8');
  const at = sql.indexOf(`CREATE TABLE ${table}`);
  const comment = sql.slice(0, at).split('\n').reverse();
  const grain: string[] = [];
  for (const line of comment.slice(1)) {
    if (!line.startsWith('--')) break;
    grain.unshift(line.replace(/^--\s?/, ''));
  }
  const reads = [...new Set([...sql.matchAll(/\b(bronze|silver|gold|seeds)\.(\w+)/g)].map((x) => `${x[1]}.${x[2]}`))]
    .filter((t) => t !== table);
  return { key: table, written_by: `sql/${schema}/${file}`, run_by: 'npm run data:transform', description: grain.join(' '), reads };
}
