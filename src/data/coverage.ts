/**
 * Coverage: for every capability slot and every day, is the need answered?
 *
 * The one function the coverage page and the MCP get_coverage tool both call,
 * so the two cannot disagree. It reads what is on disk -- L1's legs and days,
 * L3's PROFILE, L4's MATCH -- and recomputes nothing: no netting, no matching,
 * no sizing. A cell is one of
 *
 *   provided_on_site  the leg supplies the slot (equipment_provided_on_site)
 *   matched           the profile needs it that day and L4 assigned at least
 *                     one owned item. `shortfall` > 0 means owned, but fewer
 *                     than required for the trip
 *   gap               the profile needs it that day and nothing owned answers
 *
 * A day that does not need the slot has no cell.
 */

import { matchKey, profileKey } from '../store/keys.js';
import { SLOT_DEFS, type EquipmentSlot, type Gap, type MatchEntry, type ProfileEntry } from '../types.js';
import type { TripView } from './trips.js';
import { placeName } from './resolve/match-resort.js';

/** Below this an entry is drawn faded and listed as low confidence. */
export const LOW_CONFIDENCE = 0.6;

export type CellStatus = 'matched' | 'gap' | 'provided_on_site';

export interface CoverageCell {
  slot: EquipmentSlot;
  day_id: string;
  date: string;
  leg_id: string;
  status: CellStatus;
  necessity: string | null;
  confidence: number | null;
  low_confidence: boolean;
  rationale: string;
  items: { item_id: string; rationale: string }[];
  /** Trip-level: how many short of the requirement. Present on matched and gap cells. */
  shortfall: number | null;
  /** Trip-level: how many the requirement asked for, when L4 recorded a gap. */
  required: number | null;
  recommendation: string | null;
  /** The leg L4 says to buy it on, for buy_en_route. */
  sourcing_window: string | null;
  /** Which stage wrote the fact behind the cell, and when. */
  need_written_by: { key: string; stage: string; at: string };
  status_written_by: { key: string; stage: string; at: string } | null;
}

export interface Coverage {
  trip_id: string;
  days: { day_id: string; date: string; leg_id: string }[];
  /** Legs in date order, with a short place name for headers ("UCPA Val Thorens"). */
  legs: { leg_id: string; label: string; first_date: string; last_date: string; days: number }[];
  /**
   * `label` is SLOT_DEFS' functional label; `display` is the plain name a
   * person would use ("ski goggles"). `slot` is the vocabulary name, unchanged.
   */
  slots: { slot: EquipmentSlot; label: string; display: string; category: string }[];
  cells: CoverageCell[];
  /** What is missing for the grid to be complete, said plainly. */
  missing: string[];
  /**
   * Profile needs for a slot the leg provides. Netting should have removed
   * them; if one is here, L3 broke the rule and the cell shows provided_on_site.
   */
  anomalies: string[];
}

interface MatchRecord { matches: MatchEntry[]; gaps: Gap[] }

export function computeCoverage(trip: TripView): Coverage {
  const { store } = trip;
  const tripId = store.tripId;
  const missing: string[] = [];
  const rec = (key: string) => store.all().find((r) => r.key === key);

  const profileRec = rec(profileKey(tripId));
  const matchRec = rec(matchKey(tripId));
  if (!profileRec) missing.push('PROFILE (L3 has not run): no day has a need yet');
  if (!matchRec) missing.push('MATCH (L4 has not run): needs cannot be marked matched or gap');

  const profile = (profileRec?.value as ProfileEntry[] | undefined) ?? [];
  const match = (matchRec?.value as MatchRecord | undefined) ?? { matches: [], gaps: [] };
  const dayById = new Map(trip.days.map((d) => [d.day_id, d]));
  const legById = new Map(trip.legs.map((l) => [l.leg_id, l]));
  const cells: CoverageCell[] = [];
  const anomalies: string[] = [];

  for (const day of [...trip.days].sort((a, b) => a.date.localeCompare(b.date))) {
    const leg = legById.get(day.leg_id);
    for (const slot of leg?.equipment_provided_on_site ?? []) {
      cells.push({
        slot, day_id: day.day_id, date: day.date, leg_id: day.leg_id, status: 'provided_on_site',
        necessity: null, confidence: null, low_confidence: false,
        rationale: `${leg!.leg_id} supplies ${SLOT_DEFS[slot].label} on site; netted out before L3 generated needs`,
        items: [], shortfall: null, required: null, recommendation: null, sourcing_window: null,
        need_written_by: lineage(store, `TRIP#${tripId}#LEG#${leg!.leg_id}`), status_written_by: null,
      });
    }
  }

  for (const p of profile) {
    const day = dayById.get(p.day_id);
    if (!day) {
      missing.push(`PROFILE names ${p.day_id}, which is not a day of this trip`);
      continue;
    }
    if (legById.get(day.leg_id)?.equipment_provided_on_site.includes(p.capability_needed)) {
      anomalies.push(`${p.day_id} ${p.capability_needed}: PROFILE needs it but ${day.leg_id} provides it on site`);
      continue;
    }
    const items = match.matches.filter((m) => m.capability_needed === p.capability_needed)
      .map((m) => ({ item_id: m.item_id, rationale: m.rationale }));
    const gap = match.gaps.find((g) => g.capability_needed === p.capability_needed);
    cells.push({
      slot: p.capability_needed, day_id: p.day_id, date: day.date, leg_id: day.leg_id,
      status: items.length > 0 ? 'matched' : 'gap',
      necessity: p.necessity, confidence: p.confidence, low_confidence: p.confidence < LOW_CONFIDENCE,
      rationale: p.rationale, items,
      shortfall: gap?.shortfall ?? (items.length ? 0 : null),
      required: gap?.required ?? null,
      recommendation: gap?.recommendation ?? null,
      sourcing_window: gap?.sourcing_window ?? null,
      need_written_by: lineage(store, profileKey(tripId)),
      status_written_by: matchRec ? lineage(store, matchKey(tripId)) : null,
    });
  }

  const slotSet = new Set(cells.map((c) => c.slot));
  const slots = (Object.keys(SLOT_DEFS) as EquipmentSlot[])
    .filter((s) => slotSet.has(s))
    .map((s) => ({ slot: s, label: SLOT_DEFS[s].label, display: displayLabel(s), category: SLOT_DEFS[s].category }));

  const sortedDays = [...trip.days].sort((a, b) => a.date.localeCompare(b.date));
  const legs = [...trip.legs].sort((a, b) => a.start_date.localeCompare(b.start_date)).map((l) => {
    const ds = sortedDays.filter((d) => d.leg_id === l.leg_id);
    return { leg_id: l.leg_id, label: placeName(l.location).replace(/\s+/g, ' ') || l.leg_id, first_date: ds[0]?.date ?? l.start_date, last_date: ds.at(-1)?.date ?? l.start_date, days: ds.length };
  });
  // Two legs at one place ("Annecy", "Annecy") get their dates, so a header or
  // a summary line never names two different weeks the same way.
  const repeated = new Set(legs.map((l) => l.label).filter((x, i, all) => all.indexOf(x) !== i));
  for (const l of legs) {
    if (repeated.has(l.label)) l.label = `${l.label}, ${shortSpan(l.first_date, l.last_date)}`;
  }

  return {
    trip_id: tripId,
    days: sortedDays.map((d) => ({ day_id: d.day_id, date: d.date, leg_id: d.leg_id })),
    legs,
    slots,
    cells,
    missing,
    anomalies,
  };
}

function lineage(store: TripView['store'], key: string) {
  const r = store.all().find((x) => x.key === key);
  return { key, stage: r?.written_by ?? 'unknown', at: r?.written_at ?? 'unknown' };
}

/**
 * What a person would call a slot. Display only: the vocabulary name and
 * SLOT_DEFS' functional label are untouched and shown beside it in the cell
 * details. A slot not listed here is already plain and shows its label.
 */
const PLAIN_LABEL: Partial<Record<EquipmentSlot, string>> = {
  baselayer_top: 'thermal top',
  baselayer_bottom: 'thermal leggings',
  insulating_midlayer: 'warm midlayer',
  waterproof_shell: 'rain jacket',
  presentable_top_video_call: 'top for video calls',
  presentable_outfit_full: 'smart outfit',
  presentable_evening_layer: 'evening layer',
  neck_protection: 'neck gaiter',
  walking_shoes_cold_wet: 'waterproof walking shoes',
  mountaineering_boots: 'mountaineering boots',
  snow_eye_protection: 'ski goggles',
  high_spf_skin_protection: 'sunscreen',
  sleeping_bag: 'sleeping bag',
  laptop: 'laptop',
  laptop_carry: 'laptop bag',
  power_adapter: 'plug adapter',
  device_charging: 'phone charger',
  call_grade_connectivity: 'wifi good enough for video calls',
  desk_workspace: 'desk to work at',
  travel_documents: 'documents pouch',
};

/** The plain name for a slot, lower case. Display only; the vocabulary is untouched. */
export function displayLabel(slot: EquipmentSlot): string {
  return PLAIN_LABEL[slot] ?? SLOT_DEFS[slot].label;
}

/** A slot the trip is missing, either outright (gap) or in quantity (short). */
export interface MissingItem {
  slot: EquipmentSlot;
  display: string;
  /** gap: nothing owned answers it. short: something owned does, but fewer than the trip needs. */
  kind: 'gap' | 'short';
  recommendation: string | null;
  sourcing_window: string | null;
  shortfall: number | null;
  required: number | null;
  /** Days the need falls on, per leg, in date order. */
  legs: { leg_id: string; label: string; days: number }[];
  days: number;
}

/**
 * What the trip is missing, read off the same cells the grid draws, so the
 * summary and the grid cannot disagree. Gaps first, then quantities short;
 * within each, the most days first.
 */
export function summarizeCoverage(cov: Coverage): MissingItem[] {
  const out: MissingItem[] = [];
  for (const s of cov.slots) {
    const cells = cov.cells.filter((c) => c.slot === s.slot);
    const gaps = cells.filter((c) => c.status === 'gap');
    const short = cells.filter((c) => c.status === 'matched' && (c.shortfall ?? 0) > 0);
    const hit = gaps.length ? gaps : short;
    if (hit.length === 0) continue;
    const legs = cov.legs
      .map((l) => ({ leg_id: l.leg_id, label: l.label, days: hit.filter((c) => c.leg_id === l.leg_id).length }))
      .filter((l) => l.days > 0);
    out.push({
      slot: s.slot, display: s.display, kind: gaps.length ? 'gap' : 'short',
      recommendation: hit[0].recommendation, sourcing_window: hit[0].sourcing_window,
      shortfall: hit[0].shortfall, required: hit[0].required, legs, days: hit.length,
    });
  }
  return out.sort((a, b) => (a.kind === b.kind ? 0 : a.kind === 'gap' ? -1 : 1) || b.days - a.days || a.display.localeCompare(b.display));
}

/** One sentence of the headline: gaps that fall on exactly the same legs. */
export interface MissingGroup {
  legs: { leg_id: string; label: string }[];
  /** True when the group's legs are every leg of the trip. */
  whole_trip: boolean;
  items: { slot: EquipmentSlot; display: string; days: number }[];
}

/**
 * The gaps from summarizeCoverage, grouped by the set of legs they fall on, so
 * the page can say "Missing on UCPA Val Thorens, ...: ski goggles (17 days)".
 * Groups are ordered by their largest day count; items keep summarize order.
 * Shortfalls are not here: they are owned, just too few, and are listed apart.
 */
export function groupMissing(items: MissingItem[], cov: Coverage): MissingGroup[] {
  const groups = new Map<string, MissingGroup>();
  for (const m of items.filter((x) => x.kind === 'gap')) {
    const sig = m.legs.map((l) => l.leg_id).join('|');
    let g = groups.get(sig);
    if (!g) {
      g = { legs: m.legs.map((l) => ({ leg_id: l.leg_id, label: l.label })), whole_trip: m.legs.length === cov.legs.length, items: [] };
      groups.set(sig, g);
    }
    g.items.push({ slot: m.slot, display: m.display, days: m.days });
  }
  return [...groups.values()].sort((a, b) => Math.max(...b.items.map((i) => i.days)) - Math.max(...a.items.map((i) => i.days)));
}

/** "Missing on A, B and C: x (20 days), y (17 days)." */
export function missingSentence(g: MissingGroup): string {
  const where = g.whole_trip ? 'across the whole trip' : `on ${joinAnd(g.legs.map((l) => l.label))}`;
  return `Missing ${where}: ${g.items.map((i) => `${i.display} (${i.days} ${i.days === 1 ? 'day' : 'days'})`).join(', ')}.`;
}

function joinAnd(xs: string[]): string {
  // "Annecy, 12-18 Dec" carries its own comma; separate with semicolons then.
  const sep = xs.some((x) => x.includes(',')) ? '; ' : ', ';
  return xs.length <= 1 ? xs.join('') : `${xs.slice(0, -1).join(sep)} and ${xs.at(-1)}`;
}

const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
function shortSpan(a: string, b: string): string {
  const [ma, da] = [Number(a.slice(5, 7)), Number(a.slice(8, 10))];
  const [mb, db] = [Number(b.slice(5, 7)), Number(b.slice(8, 10))];
  return ma === mb ? `${da}-${db} ${MON[mb - 1]}` : `${da} ${MON[ma - 1]}-${db} ${MON[mb - 1]}`;
}
