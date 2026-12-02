/**
 * The buy list as a checklist to take shopping: Markdown with checkboxes, and
 * CSV. Rendered from a Readiness object and nothing else, so it lists exactly
 * what the panel and get_readiness list.
 */

import { WHERE_LABEL, type Readiness, type ReadinessItem, type Where } from './readiness.js';

const ORDER: Where[] = ['before', 'there', 'rent', 'decide'];

const days = (i: ReadinessItem) => `${i.days} ${i.days === 1 ? 'day' : 'days'}: ${i.legs.map((l) => `${l.label} ${l.days}`).join(', ')}`;
const how = (i: ReadinessItem) => [i.disposition_label, i.buy_on].filter(Boolean).join(' ');

export function readinessMarkdown(r: Readiness): string {
  const out = [`# Packing checklist: ${r.name ?? r.trip_id}`, '', `**${r.verdict}**`, ''];
  for (const w of ORDER) {
    const items = r.buy.filter((i) => i.where === w);
    if (!items.length) continue;
    out.push(`## ${WHERE_LABEL[w]}`, '');
    for (const i of items) {
      out.push(`- [ ] **${i.display}** (${how(i)}). ${days(i)}.${i.basis ? ` Basis: ${i.basis}.` : ''}${i.low_confidence ? ' *Low confidence.*' : ''}`);
    }
    out.push('');
  }
  if (r.short.length) {
    out.push('## Top up: you own some, but not enough', '');
    for (const i of r.short) {
      out.push(`- [ ] **${i.display}**: ${i.shortfall} more (you need ${i.required}; ${how(i)}). ${days(i)}.${i.basis ? ` Basis: ${i.basis}.` : ''}${i.low_confidence ? ' *Low confidence.*' : ''}`);
    }
    out.push('');
  }
  if (r.provided_on_site.length) {
    out.push('## Provided on site: do not pack', '');
    for (const p of r.provided_on_site) out.push(`- ${p.display} (${p.legs.map((l) => l.label).join(', ')})`);
    out.push('');
  }
  if (r.unresolved.length) {
    out.push('## Still unresolved', '');
    for (const u of r.unresolved) out.push(`- ${u.line}`);
    out.push('');
  }
  out.push('## Caveats', '', `- ${r.caveat_line}`, ...r.caveats.map((c) => `- ${c.line}`), ...r.confidence.map((c) => `- ${c}`), '');
  out.push(`Generated from trip state and the snow warehouse; trip ${r.trip_id}.`, '');
  return out.join('\n');
}

const cell = (v: string | number | boolean | null) => {
  const s = v === null ? '' : String(v);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

export const CSV_HEADER = ['status', 'group', 'item', 'vocabulary_slot', 'quantity', 'disposition', 'where_or_when', 'days', 'legs', 'basis', 'low_confidence', 'note'];

export function readinessCsv(r: Readiness): string {
  const rows: (string | number | boolean | null)[][] = [CSV_HEADER];
  for (const i of r.buy) {
    rows.push(['get', WHERE_LABEL[i.where], i.display, i.slot, i.shortfall, i.disposition, i.buy_on, i.days, i.legs.map((l) => `${l.label} (${l.days})`).join('; '), i.basis, i.low_confidence, i.confidence_note]);
  }
  for (const i of r.short) {
    rows.push(['top up', 'Top up', i.display, i.slot, i.shortfall, i.disposition, i.buy_on, i.days, i.legs.map((l) => `${l.label} (${l.days})`).join('; '), i.basis, i.low_confidence, i.confidence_note]);
  }
  return rows.map((row) => row.map(cell).join(',')).join('\n') + '\n';
}
