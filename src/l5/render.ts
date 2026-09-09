/**
 * The plan as terminal text.
 *
 * Pure: store in, string out. L5 hands it to the model through a tool and the
 * CLI prints it, so the person and the model are looking at the same thing.
 *
 * Plain ASCII. No emoji, no box drawing -- they break on Windows terminals.
 */

import type { Day, Decision, Gap, ProfileEntry, Question, Trip } from '../types.js';
import { slotLabel } from '../types.js';
import { isDayKey, isLegKey, legKey, legsPrefix, metaKey } from '../store/keys.js';
import type { TripStore } from '../store/store.js';
import type { Leg } from '../types.js';
import type { L4Output } from '../stages/l4.js';

const RECOMMENDATION_ORDER = [
  'buy_before',
  'buy_en_route',
  'rent',
  'substitute',
  'accept_risk',
] as const;

function rule(char = '-', width = 74): string {
  return char.repeat(width);
}

function heading(text: string): string {
  return `\n${text}\n${rule('=', text.length)}`;
}

export interface RenderOptions {
  /** Day-by-day profile is long. Off by default; L5 asks for it when needed. */
  includeProfile?: boolean;
  footer?: string;
}

export function renderPlan(
  store: TripStore,
  tripId: string,
  profile: ProfileEntry[],
  match: L4Output,
  options: RenderOptions = {},
): string {
  const trip = store.get<Trip>(metaKey(tripId))!;
  const legs = store
    .keys(legsPrefix(tripId))
    .filter(isLegKey)
    .map((k) => store.get<Leg>(k)!)
    .sort((a, b) => a.start_date.localeCompare(b.start_date));
  const out: string[] = [];

  out.push(heading(trip.name));
  out.push(`${trip.start_date}, ${trip.duration_days} days, ${legs.length} legs, pattern ${trip.pattern}`);
  out.push(
    `Traveller: ski ${trip.traveller.ski_level_at_departure ?? 'n/a'}; French ${trip.traveller.french_level_at_departure ?? 'n/a'} toward ${trip.traveller.french_level_target ?? 'n/a'}`,
  );
  out.push(
    `Work: ${trip.work.required_hours_local} local, ${trip.work.offset_hours}h offset, ${trip.work.work_legs.length} work legs`,
  );

  out.push(heading('Legs'));
  for (const leg of legs) {
    const supplied =
      leg.equipment_provided_on_site.length > 0
        ? `supplies ${leg.equipment_provided_on_site.map(slotLabel).join(', ')}`
        : 'supplies nothing';
    out.push(
      `${leg.leg_id.padEnd(22)} ${leg.start_date}  ${String(leg.duration_days).padStart(2)}d  ` +
        `${leg.climate_band.padEnd(19)} laundry ${(match.laundry_by_leg[leg.leg_id] ?? leg.laundry_access).padEnd(10)} load ${leg.daily_load}`,
    );
    out.push(`${' '.repeat(22)} ${supplied}`);
  }

  if (options.includeProfile) {
    out.push(heading('Attire profile'));
    const byDay = new Map<string, ProfileEntry[]>();
    for (const e of profile) {
      const bucket = byDay.get(e.day_id) ?? [];
      bucket.push(e);
      byDay.set(e.day_id, bucket);
    }
    for (const leg of legs) {
      const days = store
        .keys(legKey(tripId, leg.leg_id))
        .filter(isDayKey)
        .map((k) => store.get<Day>(k)!)
        .sort((a, b) => a.date.localeCompare(b.date));
      out.push(`\n  ${leg.leg_id} -- ${leg.location}`);
      for (const day of days) {
        out.push(`    ${day.date}  ${day.activity_type.join(' + ')}`);
        for (const e of byDay.get(day.day_id) ?? []) {
          const conf = e.confidence < 0.5 ? '  [low confidence]' : '';
          out.push(`      ${e.necessity.padEnd(12)} ${slotLabel(e.capability_needed)}${conf}`);
        }
      }
    }
  }

  out.push(heading('Quantities'));
  const dr = match.dry_run;
  out.push(
    dr.days > 0
      ? `Longest run with no laundry: ${dr.days} days, ${dr.start} to ${dr.end}, across ${dr.legs.length} leg(s) -- ${dr.legs.join(' -> ')}.`
      : 'Laundry is available every day, so nothing is sized against a dry run.',
  );
  out.push('Washable counts come from that run, not from trip length.');
  for (const c of match.laundry_conflicts) out.push(`  CONFLICT  ${c}`);
  for (const r of match.requirements) {
    const what = r.slot_role ? slotLabel(r.slot_role) : (r.item_id ?? '?');
    const run = r.longest_dry_run_days ? `, own dry run ${r.longest_dry_run_days}d` : '';
    const low = r.basis === 'stated-default' || r.confidence < 0.5 ? '  [low confidence]' : '';
    out.push(
      `  ${String(r.qty_required).padStart(2)} x ${what.padEnd(42)} basis ${r.basis}${run}${low}`,
    );
  }

  out.push(heading('Gaps'));
  out.push('buy_before first, because it is the only group with a deadline.');
  const grouped = new Map<string, Gap[]>();
  for (const g of match.gaps) {
    const bucket = grouped.get(g.recommendation) ?? [];
    bucket.push(g);
    grouped.set(g.recommendation, bucket);
  }
  for (const rec of RECOMMENDATION_ORDER) {
    const items = grouped.get(rec);
    if (!items || items.length === 0) continue;
    out.push(`\n  ${rec}`);
    for (const g of items) {
      const where = g.sourcing_window ? `  (buy on leg: ${g.sourcing_window})` : '';
      out.push(`    ${slotLabel(g.capability_needed)}  short ${g.shortfall} of ${g.required}${where}`);
      out.push(`      ${g.reasoning}`);
    }
  }

  out.push(heading('Weight'));
  const w = match.weight;
  out.push(`  owned and assigned   ${w.carried_grams} g`);
  out.push(`  plus the gap list    ${w.projected_grams - w.carried_grams} g`);
  out.push(`  projected packed     ${w.projected_grams} g`);
  out.push(`  peak daily carry     ${w.peak_daily_carry_grams} g  on ${w.peak_daily_carry_day}`);
  out.push(`  capacity             ${w.capacity_grams} g`);
  if (w.unweighed_gap_items > 0) {
    out.push(
      `  ${w.unweighed_gap_items} gap item(s) have no comparable owned item, so their weight is not in this total.`,
    );
  }
  out.push(
    w.over_capacity_grams > 0
      ? `  OVER CAPACITY by ${w.over_capacity_grams} g once the gap list is bought. Stated, not silently trimmed.`
      : `  within capacity by ${w.capacity_grams - w.projected_grams} g`,
  );

  if (match.inventory_applied.length > 0 || match.inventory_skipped.length > 0) {
    out.push(heading('Wardrobe corrections'));
    out.push('The file is the baseline; these are what you have told me since.');
    for (const u of match.inventory_applied) out.push(`  ${u.item_id}: ${u.action} -- ${u.reasoning}`);
    for (const s of match.inventory_skipped) out.push(`  NOT APPLIED  ${s.item_id}: ${s.why}`);
  }

  if (match.accommodation.length > 0) {
    out.push(heading('Accommodation requirements'));
    out.push('Not packable. Confirm these with the booking rather than sourcing them.');
    for (const a of match.accommodation) {
      out.push(`  ${slotLabel(a.slot as never)}  (legs: ${a.legs.join(', ')})`);
    }
  }

  if (match.escalations.length > 0) {
    out.push(heading('Escalate before reducing'));
    out.push('A-tier and required items short of their quantity. Not to be cut quietly.');
    for (const e of match.escalations) out.push(`  ${e}`);
  }

  const decisions = store
    .keys(`TRIP#${tripId}#DECISION`)
    .map((k) => store.get<Decision>(k)!)
    .filter(Boolean);
  if (decisions.length > 0) {
    out.push(heading('Decisions'));
    out.push('Recorded, and they survive every recomputation.');
    for (const d of decisions) {
      out.push(`  ${d.subject}: ${d.choice}`);
      out.push(`    ${d.reasoning}`);
    }
  }

  const questions = store
    .keys(`TRIP#${tripId}#QUESTION`)
    .map((k) => store.get<Question>(k)!)
    .filter(Boolean);
  const open = questions.filter((q) => q.status !== 'answered');
  if (open.length > 0) {
    out.push(heading('Outstanding questions'));
    out.push('Recorded so they are not re-asked.');
    for (const q of open) out.push(`  [${q.status}] ${q.asked}`);
  }

  if (trip.scopeFlags.length > 0) {
    out.push(heading('Scope flags'));
    for (const f of trip.scopeFlags) {
      out.push(`  ${f.capability}`);
      out.push(`    ${f.reason}`);
      out.push(`    ${f.recommendation}`);
    }
  }

  if (options.footer) {
    out.push('');
    out.push(rule());
    out.push(options.footer);
    out.push(rule());
  }

  return out.join('\n');
}
