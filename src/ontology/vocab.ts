/**
 * The vocabulary section of ontology/travel.ttl, generated from src/types.ts.
 *
 * Generated rather than hand-copied because the rule is "do not invent
 * values": the ontology may only name activity types, climate bands and slots
 * the code already has. A test regenerates this and compares, so a value added
 * on one side and not the other fails the build.
 */

import { ACTIVITY_TYPES, CLIMATE_BANDS, CLIMATE_BAND_NOTES, EQUIPMENT_SLOTS, SLOT_DEFS } from '../types.js';
import { str, subject } from './turtle.js';

export const BEGIN = '# ---- BEGIN GENERATED VOCABULARY (npm run ontology:vocab; do not edit by hand) ----';
export const END = '# ---- END GENERATED VOCABULARY ----';

export function renderVocabulary(): string {
  const out: string[] = [BEGIN, '', '# activity_type: ACTIVITY_TYPES in src/types.ts, spec section 9.'];
  for (const a of ACTIVITY_TYPES) {
    out.push(subject(`act:${a}`, [['a', 'tr:ActivityType'], ['rdfs:label', str(a)], ['tr:code', str(a)]]));
  }
  out.push('# climate_band: CLIMATE_BANDS in src/types.ts, with the evidence each was learned from.');
  for (const c of CLIMATE_BANDS) {
    out.push(subject(`climate:${c}`, [
      ['a', 'tr:ClimateBand'], ['rdfs:label', str(c)], ['tr:code', str(c)], ['rdfs:comment', str(CLIMATE_BAND_NOTES[c])],
    ]));
  }
  out.push('# Capability slots: EQUIPMENT_SLOTS and SLOT_DEFS in src/types.ts.');
  for (const s of EQUIPMENT_SLOTS) {
    const d = SLOT_DEFS[s];
    out.push(subject(`slot:${s}`, [
      ['a', 'tr:CapabilitySlot'], ['rdfs:label', str(d.label)], ['tr:code', str(s)],
      ['tr:slotCategory', str(d.category)], ['tr:typicallyRentable', str(d.typically_rentable)],
    ]));
  }
  out.push(END);
  return out.join('\n');
}

export function withVocabulary(ttl: string): string {
  const a = ttl.indexOf(BEGIN);
  const b = ttl.indexOf(END);
  if (a < 0 || b < 0) throw new Error('ontology/travel.ttl has no generated-vocabulary markers');
  return ttl.slice(0, a) + renderVocabulary() + ttl.slice(b + END.length);
}
