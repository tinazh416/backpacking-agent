/**
 * L5 — present the plan and iterate on it.
 *
 * STUB. Renders the plan and lists what is still outstanding, then stops. There
 * is no conversation yet: the real version is a main-agent loop that asks one
 * rationed question at a time and records decisions. See src/prompts/l5-iterate.md.
 *
 * Output is plain ASCII terminal text. No emoji, no box drawing -- they break
 * on Windows terminals.
 */

import { slotLabel } from '../types.js';
import type { Day, Gap, ProfileEntry, Question, StageResult, Trip } from '../types.js';
import type { L4Output } from './l4.js';
import { isDayKey, legKey, metaKey, questionsPrefix } from '../store/keys.js';
import type { TripStore } from '../store/store.js';
import { readLegs } from './l2.js';

const RECOMMENDATION_ORDER = ['buy_before', 'buy_en_route', 'rent', 'substitute', 'accept_risk'] as const;

function rule(char = '-', width = 74): string {
  return char.repeat(width);
}

function heading(text: string): string {
  return `\n${text}\n${rule('=', text.length)}`;
}

export async function runL5(
  store: TripStore,
  tripId: string,
  profile: ProfileEntry[],
  match: L4Output,
): Promise<StageResult<string>> {
  const trip = store.get<Trip>(metaKey(tripId))!;
  const legs = readLegs(store, tripId);
  const out: string[] = [];

  out.push(heading(`${trip.name}`));
  out.push(
    `${trip.start_date}, ${trip.duration_days} days, ${legs.length} legs, pattern ${trip.pattern}`,
  );
  out.push(`Traveller: ski ${trip.traveller.ski_level_at_departure}; French ${trip.traveller.french_level_at_departure} toward ${trip.traveller.french_level_target}`);
  out.push(`Work: ${trip.work.required_hours_local} local, ${trip.work.offset_hours}h offset, ${trip.work.work_legs.length} work legs`);

  // --- legs -----------------------------------------------------------------
  out.push(heading('Legs'));
  for (const leg of legs) {
    const supplied =
      leg.equipment_provided_on_site.length > 0
        ? `supplies ${leg.equipment_provided_on_site.map(slotLabel).join(', ')}`
        : 'supplies nothing';
    out.push(
      `${leg.leg_id.padEnd(18)} ${leg.start_date}  ${String(leg.duration_days).padStart(2)}d  ` +
        `${leg.climate_band.padEnd(19)} laundry ${leg.laundry_access.padEnd(10)} load ${leg.daily_load}`,
    );
    out.push(`${' '.repeat(18)} ${supplied}`);
  }

  // --- profile ---------------------------------------------------------------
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
      const entries = byDay.get(day.day_id) ?? [];
      out.push(`    ${day.date}  ${day.activity_type.join(' + ')}`);
      for (const e of entries) {
        const conf = e.confidence < 0.5 ? '  [low confidence]' : '';
        out.push(`      ${e.necessity.padEnd(12)} ${slotLabel(e.capability_needed)}${conf}`);
      }
    }
  }

  // --- requirements ----------------------------------------------------------
  out.push(heading('Quantities'));
  const dr = match.dry_run;
  out.push(
    dr.days > 0
      ? `Longest run with no laundry: ${dr.days} days, ${dr.start} to ${dr.end}, across ${dr.legs.length} leg(s) -- ${dr.legs.join(' -> ')}.`
      : 'Laundry is available every day, so nothing is sized against a dry run.',
  );
  out.push('Washable counts come from that run, not from trip length.');
  const laundry = Object.entries(match.laundry_by_leg)
    .map(([legId, v]) => `${legId}=${v}`)
    .join(', ');
  if (laundry) out.push(`Laundry after research: ${laundry}`);
  for (const c of match.laundry_conflicts) out.push(`  CONFLICT  ${c}`);
  for (const r of match.requirements) {
    const run = r.longest_dry_run_days ? `, longest laundry-free run ${r.longest_dry_run_days}d` : '';
    const low = r.basis === 'stated-default' || r.confidence < 0.5 ? '  [low confidence]' : '';
    const what = r.slot_role ? slotLabel(r.slot_role) : (r.item_id ?? '?');
    out.push(`  ${String(r.qty_required).padStart(2)} x ${what.padEnd(42)} basis ${r.basis}${run}${low}`);
  }

  // --- gaps ------------------------------------------------------------------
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
      out.push(`    ${slotLabel(g.capability_needed)}${where}`);
      out.push(`      ${g.reasoning}`);
    }
  }

  // --- weight ----------------------------------------------------------------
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

  // --- outstanding -----------------------------------------------------------
  const questions = store
    .keys(questionsPrefix(tripId))
    .map((k) => store.get<Question>(k)!);
  if (questions.length > 0) {
    out.push(heading('Outstanding questions'));
    out.push('Recorded so they are not re-asked. The real L5 asks these one at a time.');
    for (const q of questions) {
      out.push(`  [${q.status}] ${q.asked ?? (q as any).question}`);
    }
  }

  if (trip.scopeFlags.length > 0) {
    out.push(heading('Scope flags'));
    for (const f of trip.scopeFlags) {
      out.push(`  ${f.capability}: ${f.reason}`);
      out.push(`    ${f.recommendation}`);
    }
  }

  if (match.accommodation.length > 0) {
    out.push(heading('Accommodation requirements'));
    out.push('Not packable. Confirm these with the booking rather than sourcing them.');
    for (const a of match.accommodation) {
      out.push(`  ${slotLabel(a.slot as never)}  (legs: ${a.legs.join(', ')})`);
      out.push(`    ${a.rationale}`);
    }
  }

  if (match.escalations.length > 0) {
    out.push(heading('Escalate before reducing'));
    out.push('A-tier and required items short of their quantity. Not to be cut quietly.');
    for (const e of match.escalations) out.push(`  ${e}`);
  }

  out.push('');
  out.push(rule());
  out.push('L1 and L4 are real. L2 and L3 are stubs, so the research behind these');
  out.push('numbers is hardcoded and no laundry has actually been confirmed.');
  out.push('See RUN-NOTES.md.');
  out.push(rule());

  const report = out.join('\n');
  return { stage: 'L5', stubbed: true, keysWritten: [], output: report };
}
