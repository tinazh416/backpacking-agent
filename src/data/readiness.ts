/**
 * "Am I ready for this trip, and what do I still need?"
 *
 * The single source for the trip page's Ready-to-go panel, the checklist
 * export and the MCP get_readiness tool. Built only from what is already on
 * disk -- L1's legs, L3's profile, L4's match and requirements, decisions and
 * questions, research, and the warehouse's gold tables. No model, no new
 * stage, no new vocabulary: dispositions are L4's, slots are SLOT_DEFS',
 * and the grouping into before / there / rent is a reading of L4's values.
 */

import { existsSync } from 'node:fs';
import type { DuckDBConnection } from '@duckdb/node-api';
import { matchKey, metaKey } from '../store/keys.js';
import type { Gap, Question, Requirement, Trip } from '../types.js';
import { computeCoverage, summarizeCoverage, type Coverage, type MissingItem } from './coverage.js';
import { legResearch, openTrip, type TripView } from './trips.js';
import { skiLegData } from './trip-data.js';
import { SOURCES } from './sources.js';
import { openWarehouse, query } from './warehouse.js';
import { SNOW_TOPIC, SNOW_WRITER } from './snow/findings.js';

export type Where = 'before' | 'there' | 'rent' | 'decide';

export const WHERE_LABEL: Record<Where, string> = {
  before: 'Buy before you go',
  there: 'Buy there',
  rent: 'Rent there',
  decide: 'Decide: substitute, go without, or not in the gap list',
};

const DISPOSITION_LABEL: Record<string, string> = {
  buy_before: 'buy before you go',
  buy_en_route: 'buy there',
  rent: 'rent',
  substitute: 'substitute something you own',
  accept_risk: 'go without (accept the risk)',
};

export interface ReadinessItem {
  slot: string;
  display: string;
  where: Where;
  /** L4's disposition, unchanged. Null when L4 recorded no gap for it. */
  disposition: string | null;
  disposition_label: string;
  /** Where or when L4 says to source it: "in Chamonix", or L4's own words when it is not a leg. */
  buy_on: string | null;
  legs: { leg_id: string; label: string; days: number }[];
  days: number;
  required: number | null;
  shortfall: number | null;
  /** How L4 sized it: laundry-cycle, one-per-trip, per-day or stated-default. */
  basis: string | null;
  basis_note: string | null;
  reasoning: string | null;
  low_confidence: boolean;
  confidence_note: string | null;
}

export interface Readiness {
  trip_id: string;
  name: string | null;
  has_plan: boolean;
  ready: boolean;
  /** Items to get plus items to top up. */
  open_gaps: number;
  verdict: string;
  buy: ReadinessItem[];
  short: ReadinessItem[];
  provided_on_site: { slot: string; display: string; legs: { leg_id: string; label: string; days: number }[] }[];
  unresolved: { kind: 'resort' | 'question' | 'disagreement'; line: string; leg_id?: string; key?: string }[];
  caveats: { source: string; line: string; license: string; local_only: boolean; card: string }[];
  caveat_line: string;
  confidence: string[];
}

const where = (d: string | null): Where =>
  d === 'buy_before' ? 'before' : d === 'buy_en_route' ? 'there' : d === 'rent' ? 'rent' : 'decide';

function item(m: MissingItem, cov: Coverage, gaps: Gap[], reqs: Requirement[]): ReadinessItem {
  const gap = gaps.find((g) => g.capability_needed === m.slot);
  const req = reqs.find((r) => r.slot_role === m.slot);
  const cells = cov.cells.filter((c) => c.slot === m.slot && (c.status === 'gap' || c.status === 'matched'));
  const lowCells = cells.filter((c) => c.low_confidence);
  const reasons: string[] = [];
  if (lowCells.length) {
    reasons.push(`L3 gave the need low confidence on ${lowCells.length} of ${cells.length} days (lowest ${Math.min(...lowCells.map((c) => c.confidence ?? 1))})`);
  }
  if (req?.basis === 'stated-default') reasons.push('the quantity is a stated default, not derived from the trip');
  else if (req && req.confidence < 0.6) reasons.push(`L4 sized it at confidence ${req.confidence}`);
  // L4's sourcing window is usually a leg id ("buy in Chamonix"), but for some
  // dispositions it is free text ("before departing on leg-1-approach"); quote that as written.
  const leg = m.sourcing_window ? cov.legs.find((l) => l.leg_id === m.sourcing_window) : undefined;
  const buyOn = leg ? `in ${leg.label}` : m.sourcing_window;
  return {
    slot: m.slot,
    display: m.display,
    where: where(m.recommendation),
    disposition: m.recommendation,
    disposition_label: m.recommendation ? DISPOSITION_LABEL[m.recommendation] ?? m.recommendation : 'not in the gap list, so no sourcing advice',
    buy_on: buyOn,
    legs: m.legs,
    days: m.days,
    required: req?.qty_required ?? m.required,
    shortfall: m.shortfall,
    basis: req?.basis ?? null,
    basis_note: req?.rationale ?? null,
    reasoning: gap?.reasoning ?? null,
    low_confidence: reasons.length > 0,
    confidence_note: reasons.length ? reasons.join('; ') : null,
  };
}

/**
 * Everything the panel, the export and the tool show. `conn` is the warehouse,
 * read-only; without it the conditions parts say they are unavailable rather
 * than being left out silently.
 */
export async function computeReadiness(trip: TripView, conn: DuckDBConnection | null, stateDir = 'state'): Promise<Readiness> {
  const tripId = trip.store.tripId;
  const meta = trip.store.get<Trip>(metaKey(tripId));
  const cov = computeCoverage(trip);
  const summary = summarizeCoverage(cov);
  const match = trip.store.get<{ gaps: Gap[] }>(matchKey(tripId));
  const gaps = match?.gaps ?? [];
  const reqs = trip.store.list<Requirement>(`TRIP#${tripId}#REQUIREMENT`);
  const has_plan = cov.missing.length === 0;

  const buy = summary.filter((m) => m.kind === 'gap').map((m) => item(m, cov, gaps, reqs));
  const short = summary.filter((m) => m.kind === 'short').map((m) => item(m, cov, gaps, reqs));

  const provided_on_site = cov.slots
    .map((s) => {
      const cells = cov.cells.filter((c) => c.slot === s.slot && c.status === 'provided_on_site');
      const legs = cov.legs.map((l) => ({ leg_id: l.leg_id, label: l.label, days: cells.filter((c) => c.leg_id === l.leg_id).length })).filter((l) => l.days > 0);
      return { slot: s.slot, display: s.display, legs };
    })
    .filter((p) => p.legs.length > 0);

  // --- unresolved -----------------------------------------------------------
  const unresolved: Readiness['unresolved'] = [];
  const legLabel = (id: string) => cov.legs.find((l) => l.leg_id === id)?.label ?? id;
  const caveats: Readiness['caveats'] = [];
  const confidence: string[] = [];

  if (conn) {
    const legs = await skiLegData(conn, tripId, stateDir);
    for (const l of legs) {
      if (l.match.status === 'unresolved') {
        const cands = l.match.candidates.map((c) => c.resort_name);
        unresolved.push({
          kind: 'resort', leg_id: l.leg_id,
          line: `${legLabel(l.leg_id)}: no resort matched${cands.length ? ` (${cands.length} candidates: ${cands.join('; ')})` : ''}, so there are no conditions data for this leg.`,
        });
      }
      for (const d of l.conditions?.disagreements ?? []) {
        const unit = /\((m|cm)\)/.exec(d.quantity)?.[1] ?? '';
        const said = [...new Set(d.research.map((r) => `${r.value} ${unit}`.trim()))].join(', ');
        unresolved.push({
          kind: 'disagreement', leg_id: l.leg_id, key: d.research[0]?.research_key,
          line: `${legLabel(l.leg_id)}: research puts the ${d.quantity.replace(/ \(.*\)$/, '')} at ${said}; the dataset says ${d.dataset.value} ${unit} (${d.dataset.field}).`,
        });
      }
    }
    const used = new Set(legs.flatMap((l) => (l.facts?.sources ?? []).map((s) => s.source)));
    if (legs.length === 0) {
      caveats.push({ source: 'none', license: '-', local_only: false, card: '-', line: 'No leg has a lift-served ski day, so no snow conditions data apply to this trip.' });
    }
    for (const s of SOURCES.filter((x) => used.has(x.source))) {
      const q = await query<{ rule: string; action: string; rows: number }>(conn,
        'SELECT rule, action, rows FROM gold.data_quality_summary WHERE source = ? ORDER BY rows DESC', [s.source]);
      const span = s.source === 'ski-resorts'
        ? (await query<{ a: string; b: string }>(conn, "SELECT strftime(min(month), '%Y-%m') AS a, strftime(max(month), '%Y-%m') AS b FROM gold.fact_snow_cover_monthly"))[0]
        : (await query<{ a: string; b: string }>(conn, "SELECT strftime(min(date), '%Y-%m-%d') AS a, strftime(max(date), '%Y-%m-%d') AS b FROM gold.fact_snowfall_daily"))[0];
      const quarantined = q.filter((r) => r.action !== 'flagged').reduce((n, r) => n + r.rows, 0);
      const flagged = q.filter((r) => r.action === 'flagged').reduce((n, r) => n + r.rows, 0);
      caveats.push({
        source: s.source, license: s.license, local_only: s.local_only, card: `data/cards/${s.source}.md`,
        line: `${s.title} (${s.license}${s.local_only ? ', local use only' : ''}), downloaded ${s.downloaded}; ` +
          `${s.source === 'ski-resorts' ? 'snow cover' : 'daily snowfall'} covers ${span?.a} to ${span?.b}; ` +
          `${quarantined} values quarantined${flagged ? `, ${flagged} rows flagged` : ''}.`,
      });
    }
  } else {
    caveats.push({ source: 'warehouse', license: '-', local_only: false, card: '-', line: 'The snow warehouse is not built, so resort matches, conditions data and their caveats are not shown (npm run data:load && npm run data:transform).' });
  }

  for (const k of trip.store.keys(`TRIP#${tripId}#QUESTION`)) {
    const q = trip.store.get<Question>(k)!;
    if (q.status === 'open') unresolved.push({ kind: 'question', key: k, line: `Open question: ${q.asked}` });
  }

  // --- confidence -------------------------------------------------------------
  for (const it of [...buy, ...short]) {
    if (it.low_confidence) confidence.push(`${it.display.charAt(0).toUpperCase()}${it.display.slice(1)}: ${it.confidence_note}.`);
  }
  for (const l of trip.legs) {
    for (const r of legResearch(trip, l.leg_id, SNOW_TOPIC).filter((x) => x.written_by === SNOW_WRITER)) {
      const low = r.findings.filter((f) => f.confidence < 0.5);
      if (low.length) confidence.push(`${legLabel(l.leg_id)}: the snow line is an estimate from snow cover (confidence ${Math.min(...low.map((f) => f.confidence))}).`);
    }
  }

  const open_gaps = buy.length + short.length;
  const ready = has_plan && open_gaps === 0;
  const verdict = !has_plan
    ? `No plan yet: ${cov.missing.join('; ')}.`
    : ready
      ? 'Ready: every need on every day is covered by something you own or provided on site.'
      : `Not ready: ${buy.length} ${buy.length === 1 ? 'thing' : 'things'} to get and ${short.length} to top up.`;
  const n = (k: string) => unresolved.filter((u) => u.kind === k).length;
  const plural = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`;
  const sources = caveats.filter((c) => SOURCES.some((s) => s.source === c.source));
  const caveat_line = [
    n('resort') ? `${plural(n('resort'), 'ski leg has', 'ski legs have')} no conditions data` : null,
    n('disagreement') ? `research and data disagree in ${plural(n('disagreement'), 'place', 'places')}` : null,
    sources.length ? `snow conditions rest on ${sources.map((c) => c.line.split(' (')[0]).join(' and ')} data` : null,
    caveats.find((c) => c.source === 'none' || c.source === 'warehouse')?.line.replace(/\.$/, '') ?? null,
    confidence.length ? plural(confidence.length, 'low-confidence part', 'low-confidence parts') : null,
  ].filter(Boolean).join('; ');

  return {
    trip_id: tripId, name: meta?.name ?? null, has_plan, ready, open_gaps, verdict,
    buy, short, provided_on_site, unresolved, caveats,
    caveat_line: caveat_line || 'No caveats.',
    confidence,
  };
}

/** Open the trip and, if it is built, the warehouse (read-only), and compute. */
export async function readinessFor(tripId: string, stateDir = 'state', warehouseFile = 'data/warehouse/snow.duckdb'): Promise<Readiness> {
  const trip = openTrip(tripId, stateDir);
  if (!existsSync(warehouseFile)) return computeReadiness(trip, null, stateDir);
  const wh = await openWarehouse(warehouseFile, true);
  try {
    return await computeReadiness(trip, wh.conn, stateDir);
  } finally {
    wh.close();
  }
}
