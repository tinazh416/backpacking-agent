/**
 * One trip, plus the resorts its ski legs resolved to and their data, as
 * instance triples. Reads trip state and gold read-only.
 *
 * Without a warehouse (conn = null) the trip side is still exported, and the
 * resort side is simply absent: the queries that need it return nothing
 * rather than something invented.
 */

import { readFileSync } from 'node:fs';
import type { DuckDBConnection } from '@duckdb/node-api';
import { decisionKey, profileKey } from '../store/keys.js';
import type { Decision, Item, ProfileEntry, Trip } from '../types.js';
import { applyInventoryUpdates } from '../l4/inventory.js';
import { openTrip, legResearch } from '../data/trips.js';
import { skiLegData } from '../data/trip-data.js';
import { SOURCES } from '../data/sources.js';
import { query } from '../data/warehouse.js';
import { PREFIXES, bool, date, iri, num, str, subject } from './turtle.js';

export async function exportTrip(
  conn: DuckDBConnection | null, tripId: string, stateDir = 'state', wardrobeFile = 'specs/wardrobe.json',
): Promise<string> {
  const trip = openTrip(tripId, stateDir);
  const { store } = trip;
  const meta = store.get<Trip>(`TRIP#${tripId}#META`);
  const T = iri('trip', tripId);
  const L = (legId: string) => iri('trip', tripId, 'leg', legId);
  const D = (dayId: string) => iri('trip', tripId, 'day', dayId);
  const out: string[] = [PREFIXES, ''];

  out.push(subject(T, [
    ['a', 'tr:Trip'], ['tr:tripId', str(tripId)], ['rdfs:label', meta ? str(meta.name) : null],
    ['tr:startDate', meta ? date(meta.start_date) : null], ['tr:durationDays', meta ? num(meta.duration_days) : null],
    ['tr:hasLeg', trip.legs.map((l) => L(l.leg_id))],
  ]));
  for (const l of trip.legs) {
    out.push(subject(L(l.leg_id), [
      ['a', 'tr:Leg'], ['tr:legId', str(l.leg_id)], ['tr:location', str(l.location)],
      ['tr:startDate', date(l.start_date)], ['tr:durationDays', num(l.duration_days)],
      ['tr:climateBand', `climate:${l.climate_band}`],
      ['tr:providesOnSite', l.equipment_provided_on_site.map((s) => `slot:${s}`)],
      ['tr:hasDay', trip.days.filter((d) => d.leg_id === l.leg_id).map((d) => D(d.day_id))],
    ]));
  }
  for (const d of trip.days) {
    out.push(subject(D(d.day_id), [
      ['a', 'tr:Day'], ['tr:dayId', str(d.day_id)], ['tr:date', date(d.date)], ['tr:inLeg', L(d.leg_id)],
      ['tr:activityType', d.activity_type.map((a) => `act:${a}`)],
    ]));
  }

  const profile = store.get<ProfileEntry[]>(profileKey(tripId)) ?? [];
  for (const p of profile) {
    out.push(subject(iri('trip', tripId, 'need', p.day_id, p.capability_needed), [
      ['a', 'tr:ProfileEntry'], ['tr:forDay', D(p.day_id)], ['tr:capability', `slot:${p.capability_needed}`],
      ['tr:necessity', str(p.necessity)], ['tr:confidence', num(p.confidence)], ['tr:writtenBy', str('L3')],
    ]));
  }

  // What the traveller owns: the wardrobe file with this trip's inventory decisions applied, as L4 sees it.
  const wardrobe = (JSON.parse(readFileSync(wardrobeFile, 'utf8')) as { items: Item[] }).items;
  const decisions = store.keys(decisionKey(tripId, 'x').replace(/#x$/, '')).map((k) => store.get<Decision>(k)!);
  for (const item of applyInventoryUpdates(wardrobe, decisions).items) {
    out.push(subject(iri('item', item.item_id), [
      ['a', 'tr:Item'], ['rdfs:label', str(item.name)], ['tr:code', str(item.item_id)],
      ['tr:quantityOwned', num(item.quantity_owned)], ['tr:satisfies', (item.satisfies ?? []).map((s) => `slot:${s}`)],
    ]));
  }

  for (const l of trip.legs) {
    for (const r of legResearch(trip, l.leg_id)) {
      r.findings.forEach((f, i) => {
        out.push(subject(iri('trip', tripId, 'finding', l.leg_id, r.topic, r.as_of, String(i)), [
          ['a', 'tr:ResearchFinding'], ['tr:aboutLeg', L(l.leg_id)], ['tr:aboutDay', f.day_id ? D(f.day_id) : null],
          ['tr:topic', str(r.topic)], ['tr:asOf', date(r.as_of)], ['tr:confidence', num(f.confidence)],
          ['tr:researchRegime', str(f.source)], ['tr:text', str(f.finding)], ['tr:recordKey', str(r.key)],
          ['tr:writtenBy', str(r.written_by)],
        ]));
      });
    }
  }

  if (conn) out.push(...(await warehouseSide(conn, tripId, stateDir, L)));
  return out.join('\n');
}

async function warehouseSide(
  conn: DuckDBConnection, tripId: string, stateDir: string, L: (legId: string) => string,
): Promise<string[]> {
  const out: string[] = [];
  for (const s of SOURCES) {
    out.push(subject(`src:${s.source}`, [
      ['a', 'tr:Source'], ['rdfs:label', str(s.title)], ['tr:license', str(s.license)],
      ['tr:localOnly', bool(s.local_only)], ['tr:url', str(s.url)],
    ]));
  }
  const resorts = new Set<number>();
  for (const leg of await skiLegData(conn, tripId, stateDir)) {
    if (leg.match.status === 'unresolved') {
      out.push(subject(L(leg.leg_id), [['tr:resortCandidate', leg.match.candidates.map((c) => iri('resort', String(c.resort_id)))]]));
      leg.match.candidates.forEach((c) => resorts.add(c.resort_id));
      continue;
    }
    resorts.add(leg.match.resort_id);
    out.push(subject(L(leg.leg_id), [
      ['tr:atResort', iri('resort', String(leg.match.resort_id))],
      ['tr:resortMatchType', str(leg.match.match_type)], ['tr:resortMatchBasis', str(leg.match.basis)],
    ]));
    const f = leg.facts!;
    const R = iri('resort', String(f.resort.resort_id));
    for (const c of f.snow_cover) {
      out.push(subject(iri('obs', 'cover', f.resort.grid_cell_id, String(c.month)), [
        ['a', 'tr:Observation, tr:SnowCoverObservation'], ['tr:ofGridCell', iri('gridcell', f.resort.grid_cell_id)],
        ['tr:month', num(c.month)], ['tr:snowCoverPct', num(c.snow_cover_pct)], ['tr:coverBasis', str(c.cover_basis)],
        ['tr:fromSource', 'src:ski-resorts'],
      ]));
    }
    for (const m of f.snowfall_by_month) {
      out.push(subject(iri('obs', 'snowfall', String(f.resort.resort_id), String(m.month)), [
        ['a', 'tr:Observation, tr:SnowfallObservation'], ['tr:ofResort', R], ['tr:month', num(m.month)],
        ['tr:reportedDays', num(m.reported_days)], ['tr:meanNewSnowCm', num(m.mean_new_snow_cm)],
        ['tr:baseDepthMedianCm', m.base_depth_median_cm === null ? null : num(m.base_depth_median_cm)],
        ['tr:fromSource', 'src:resort-daily-snowfall'],
      ]));
    }
    leg.conditions!.comparisons.forEach((c, i) => {
      out.push(subject(iri('trip', tripId, 'comparison', leg.leg_id, String(i)), [
        ['a', 'tr:Comparison'], ['tr:forLeg', L(leg.leg_id)], ['tr:quantity', str(c.quantity)], ['tr:verdict', str(c.verdict)],
        ['tr:datasetValue', c.dataset.value === null ? null : str(String(c.dataset.value))], ['tr:datasetField', str(c.dataset.field)],
        ['tr:fromSource', `src:${c.dataset.source}`],
        ['tr:researchValue', [...new Set(c.research.map((r) => r.value))].map(num)],
        ['tr:recordKey', [...new Set(c.research.map((r) => str(r.research_key)))]],
      ]));
    });
  }

  for (const id of resorts) {
    const [r] = await query<Record<string, unknown>>(conn,
      'SELECT resort_id, resort_name, original_name, highest_point_m, lowest_point_m, grid_cell_id, location_suspect FROM gold.dim_resort WHERE resort_id = ?', [id]);
    const R = iri('resort', String(id));
    out.push(subject(R, [
      ['a', 'tr:Resort'], ['tr:resortId', num(id)], ['rdfs:label', str(String(r.resort_name))],
      ['tr:originalName', str(String(r.original_name))],
      ['tr:highestPointM', r.highest_point_m === null ? null : num(Number(r.highest_point_m))],
      ['tr:lowestPointM', r.lowest_point_m === null ? null : num(Number(r.lowest_point_m))],
      ['tr:inGridCell', iri('gridcell', String(r.grid_cell_id))], ['tr:locationSuspect', bool(Boolean(r.location_suspect))],
      ['tr:fromSource', 'src:ski-resorts'],
    ]));
    out.push(subject(iri('gridcell', String(r.grid_cell_id)), [['a', 'tr:GridCell'], ['tr:gridCellId', str(String(r.grid_cell_id))]]));
    const issues = await query<Record<string, unknown>>(conn,
      `SELECT q.source, q.rule, q.action, q.raw_value, q.source_file, q.row_number FROM gold.quarantine q
       JOIN gold.dim_resort d ON d.resort_id = ?
       WHERE (q.source_file = d.source_file AND q.row_number = d.row_number)
          OR q.source_file IN (SELECT source_file FROM gold.fact_snowfall_daily WHERE resort_id = d.resort_id)`, [id]);
    for (const q of issues) {
      out.push(subject(iri('issue', String(q.source_file), String(q.row_number), String(q.rule)), [
        ['a', 'tr:QualityIssue'], ['tr:rule', str(String(q.rule))], ['tr:action', str(String(q.action))],
        ['tr:rawValue', q.raw_value === null ? null : str(String(q.raw_value))], ['tr:affectsResort', R],
        ['tr:fromSource', `src:${q.source}`],
      ]));
    }
  }
  return out;
}
