/**
 * Before and after a re-plan: which day needs and which gaps changed.
 *
 * L3 regenerates the whole profile and is not deterministic, so a change is
 * credited to the snow findings only when its rationale cites them (SNOW_CITED).
 * Everything else is listed as changed without citing snow -- run-to-run
 * variance until shown otherwise.
 */

import type { Gap, ProfileEntry, Requirement } from '../../types.js';

export const SNOW_CITED = /snow line|snow-exposure|\[dataset|dataset|underfoot|snow and ice|packed snow|icy (village|street|surface)/i;

export interface PlanSnapshot { profile: ProfileEntry[]; gaps: Gap[]; requirements: Requirement[] }

export interface NeedChange {
  day_id: string;
  slot: string;
  change: 'added' | 'removed' | 'necessity';
  before: string | null;
  after: string | null;
  cites_snow: boolean;
  rationale: string;
}

export interface GapChange {
  slot: string;
  change: 'added' | 'removed' | 'changed';
  before: string | null;
  after: string | null;
}

export function diffPlans(before: PlanSnapshot, after: PlanSnapshot) {
  const key = (p: ProfileEntry) => `${p.day_id} ${p.capability_needed}`;
  const b = new Map(before.profile.map((p) => [key(p), p]));
  const a = new Map(after.profile.map((p) => [key(p), p]));
  const needs: NeedChange[] = [];
  for (const [k, p] of a) {
    const o = b.get(k);
    if (!o) {
      needs.push({ day_id: p.day_id, slot: p.capability_needed, change: 'added', before: null, after: p.necessity, cites_snow: SNOW_CITED.test(p.rationale), rationale: p.rationale });
    } else if (o.necessity !== p.necessity) {
      needs.push({ day_id: p.day_id, slot: p.capability_needed, change: 'necessity', before: o.necessity, after: p.necessity, cites_snow: SNOW_CITED.test(p.rationale), rationale: p.rationale });
    }
  }
  for (const [k, o] of b) {
    if (!a.has(k)) {
      needs.push({ day_id: o.day_id, slot: o.capability_needed, change: 'removed', before: o.necessity, after: null, cites_snow: SNOW_CITED.test(o.rationale), rationale: o.rationale });
    }
  }
  needs.sort((x, y) => x.day_id.localeCompare(y.day_id) || x.slot.localeCompare(y.slot));

  const g = (x: Gap) => `${x.recommendation}, short ${x.shortfall} of ${x.required}`;
  const bg = new Map(before.gaps.map((x) => [x.capability_needed, x]));
  const ag = new Map(after.gaps.map((x) => [x.capability_needed, x]));
  const gaps: GapChange[] = [];
  for (const [s, x] of ag) {
    const o = bg.get(s);
    if (!o) gaps.push({ slot: s, change: 'added', before: null, after: g(x) });
    else if (g(o) !== g(x)) gaps.push({ slot: s, change: 'changed', before: g(o), after: g(x) });
  }
  for (const [s, o] of bg) if (!ag.has(s)) gaps.push({ slot: s, change: 'removed', before: g(o), after: null });

  const rq = (r: Requirement) => `${r.qty_required} (${r.basis})`;
  const br = new Map(before.requirements.map((r) => [String(r.slot_role ?? r.item_id), r]));
  const ar = new Map(after.requirements.map((r) => [String(r.slot_role ?? r.item_id), r]));
  const requirements = [...new Set([...br.keys(), ...ar.keys()])].flatMap((s) => {
    const o = br.get(s);
    const n = ar.get(s);
    const was = o ? rq(o) : null;
    const now = n ? rq(n) : null;
    return was === now ? [] : [{ slot: s, before: was, after: now }];
  });

  return {
    entries: { before: before.profile.length, after: after.profile.length },
    needs,
    needs_citing_snow: needs.filter((n) => n.cites_snow),
    gaps,
    requirements,
  };
}
