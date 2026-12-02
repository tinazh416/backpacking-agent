/**
 * Entity resolution (leg -> dim_resort) and research-vs-dataset reconciliation.
 *
 * The matcher and the claim extractor are pure, so most of this runs on
 * hand-built inputs. The last block runs against the committed trip states
 * and, when present, the real warehouse.
 */

import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { matchResort, normalize, type ResortRef } from '../src/data/resolve/match-resort.js';
import { extractClaims } from '../src/data/reconcile/claims.js';
import { reconcileLeg } from '../src/data/reconcile/conditions.js';
import type { ResortFacts } from '../src/data/reconcile/dataset.js';
import { legResearch, openTrip, skiLegs, type ResearchRecord } from '../src/data/trips.js';
import { WAREHOUSE_FILE, openWarehouse, query } from '../src/data/warehouse.js';
import { skiLegData } from '../src/data/trip-data.js';

const REFS: ResortRef[] = [
  { resort_id: 218, original_name: 'Telluride', resort_name: 'Telluride', country: 'United States' },
  { resort_id: 57, original_name: "Tignes - ?Val d'Ise?re", resort_name: "Tignes - Val d'Isere", country: 'France' },
  { resort_id: 69, original_name: 'La Tania-Val Thorens/?Les Menuires/?Me?ribel (Les 3 Valle?es)', resort_name: 'La Tania-Val Thorens/Les Menuires/Meribel (Les 3 Vallees)', country: 'France' },
  { resort_id: 74, original_name: 'Val Thorens (Les 3 Valle?es)', resort_name: 'Val Thorens (Les 3 Vallees)', country: 'France' },
  { resort_id: 78, original_name: 'Grands Montets-Argentie?re (Chamonix)', resort_name: 'Grands Montets-Argentiere (Chamonix)', country: 'France' },
  { resort_id: 301, original_name: 'Bre?vent-?Fle?ge?re-Chamonix-', resort_name: 'Brevent-Flegere-Chamonix-', country: 'France' },
  { resort_id: 303, original_name: 'Les Houches-?Saint-Gervais-Prarion-?Bellevue-Chamonix-', resort_name: 'Les Houches-Saint-Gervais-Prarion-Bellevue-Chamonix-', country: 'France' },
];

describe('matchResort', () => {
  it('matches an exact name first', () => {
    const m = matchResort('Telluride, Colorado (2660m)', REFS);
    expect(m).toMatchObject({ status: 'matched', resort_id: 218, match_type: 'exact' });
  });

  it('picks the standalone Val Thorens over the combined area, and records why', () => {
    const m = matchResort('UCPA Val Thorens, France (2300m)', REFS);
    expect(m.status).toBe('matched');
    if (m.status !== 'matched') return;
    expect(m.resort_id).toBe(74);
    expect(m.basis).toMatch(/standalone/);
    expect(m.basis).toContain('(69)');
    expect(m.candidates.map((c) => c.resort_id).sort()).toEqual([69, 74]);
  });

  it('matches a place that is one named part of a combined area, when it is the only one', () => {
    const m = matchResort('UCPA Tignes Val Claret, France (2100m)', REFS);
    expect(m).toMatchObject({ status: 'matched', resort_id: 57, match_type: 'normalized_part' });
  });

  it('leaves Chamonix unresolved: three ski areas carry the name and none is the whole of it', () => {
    const m = matchResort('UCPA Chamonix, France (valley ~1000m; ski areas higher)', REFS);
    expect(m.status).toBe('unresolved');
    expect(m.candidates.map((c) => c.resort_id).sort((a, b) => a - b)).toEqual([78, 301, 303]);
  });

  it('removes accents and the source\'s "?" before comparing', () => {
    expect(normalize("Val d'Isère")).toBe(normalize("Val d'Ise?re"));
    expect(matchResort("Val d'Isère, France", REFS)).toMatchObject({ status: 'matched', resort_id: 57 });
  });

  it('never guesses a near-miss', () => {
    expect(matchResort('Tellurid, Colorado', REFS)).toMatchObject({ status: 'unresolved', candidates: [] });
  });
});

describe('extractClaims', () => {
  const pos = (t: string) => extractClaims(t).map((c) => [c.kind, c.value, c.position]);

  it('reads base and top elevations by the word next to them', () => {
    expect(pos('The quoted averages are for the 2300m resort base. Lifts serve terrain to ~3,200 m.')).toEqual([
      ['elevation_m', 2300, 'base'],
      ['elevation_m', 3200, 'top'],
    ]);
  });

  it('does not bind across "or", or to a word it points away from', () => {
    expect(pos('No figure was retrieved for 2100 m or the glacier top')).toEqual([['elevation_m', 2100, null]]);
    expect(pos('beginner progression moves above base to ~2500-2600m')).toEqual([['elevation_m', 2600, null]]);
  });

  it('skips vertical drops and snowfall amounts', () => {
    expect(extractClaims('climbs nearly 1800 vertical metres over 37 km')).toEqual([]);
    expect(extractClaims('December ~34 cm accumulation per week')).toEqual([]);
  });

  it('reads base snow depth', () => {
    expect(pos('~116cm top / ~66cm bottom in December')).toEqual([
      ['snow_depth_cm', 116, 'top'],
      ['snow_depth_cm', 66, 'base'],
    ]);
  });
});

function facts(over: Partial<ResortFacts> = {}): ResortFacts {
  return {
    resort: {
      resort_id: 218, resort_name: 'Telluride', original_name: 'Telluride', country: 'United States',
      highest_point_m: 3815, lowest_point_m: 2659, grid_cell_id: '37.875,-107.875', location_suspect: false,
      snowfall_resort: 'Telluride - Colorado', latitude: 37.9374939, longitude: -107.812285,
    },
    snow_cover: [],
    snowfall_by_month: [
      { month: 2, reported_days: 80, seasons: 8, mean_new_snow_cm: 9, base_depth_p10_cm: 80, base_depth_median_cm: 110, base_depth_p90_cm: 150, base_depth_unknown_days: 0 },
    ],
    sources: [],
    ...over,
  };
}

function record(finding: string, as_of = '2027-01-10'): ResearchRecord {
  return {
    key: `TRIP#t#LEG#L1#RESEARCH#conditions:snow#${as_of}`, leg_id: 'L1', topic: 'conditions:snow', as_of,
    written_by: 'L2', written_at: as_of, findings: [{ leg_id: 'L1', day_id: null, topic: 'conditions:snow', finding, source: 'climatology', as_of, confidence: 0.6, provenance: 'test' }],
  };
}

describe('reconcileLeg', () => {
  it('calls base elevation vs village elevation not comparable, and still compares top against top', () => {
    const r = reconcileLeg('L1', [2], [record('Mountain Village sits at 2900m base, and lifts run up to 3800m.')], facts());
    const base = r.comparisons.find((c) => c.quantity.startsWith('base elevation'))!;
    expect(base.verdict).toBe('not_comparable');
    expect(base.why).toBe('ski area lowest lift vs village elevation');
    expect(base.dataset.value).toBe(2659);
    expect(base.research[0]).toMatchObject({ value: 2900, refers_to: 'village_elevation', topic: 'conditions:snow', as_of: '2027-01-10' });
    expect(r.comparisons.find((c) => c.quantity.startsWith('top elevation'))!.verdict).toBe('agree');
    expect(r.disagreements).toHaveLength(0);
    expect(r.not_comparable.map((c) => c.quantity)).toEqual(['base elevation (m)']);
  });

  it('reports a like-for-like disagreement with both values side by side', () => {
    const r = reconcileLeg('L1', [2], [record('The lowest lift is at 2900m. Lifts serve terrain up to 3300m.')], facts());
    const base = r.comparisons.find((c) => c.quantity.startsWith('base elevation'))!;
    expect(base.verdict).toBe('disagree');
    expect(base.research[0]).toMatchObject({ value: 2900, refers_to: 'lowest_lift' });
    const top = r.comparisons.find((c) => c.quantity.startsWith('top elevation'))!;
    expect(top.verdict).toBe('disagree');
    expect(top.why).toBe('research says 3300; dataset says 3815');
    expect(r.disagreements.map((c) => c.quantity)).toEqual(['base elevation (m)', 'top elevation (m)']);
  });

  it('compares only the like-for-like figures when a row has both kinds', () => {
    const r = reconcileLeg('L1', [2], [record('The village sits at 2900m. The lowest lift is at 2700m.')], facts());
    const base = r.comparisons.find((c) => c.quantity.startsWith('base elevation'))!;
    expect(base.verdict).toBe('agree');
    expect(base.why).toMatch(/village elevation figures not compared/);
  });

  it('does not compare a mountain summit with the top of the lifts', () => {
    const r = reconcileLeg('L1', [2], [record('Views to the summit at 4200m')], facts());
    const top = r.comparisons.find((c) => c.quantity.startsWith('top elevation'))!;
    expect(top.verdict).toBe('not_comparable');
    expect(top.why).toBe('ski area highest lift vs mountain summit');
  });

  it('compares base depth against the dataset range for the leg\'s months only', () => {
    const inside = reconcileLeg('L1', [2], [record('Typical February base of 120 cm base depth')], facts());
    expect(inside.comparisons.find((c) => c.kind === 'snow_depth_cm')!.verdict).toBe('agree');
    const outside = reconcileLeg('L1', [2], [record('Expect a 300 cm base this month')], facts());
    expect(outside.comparisons.find((c) => c.kind === 'snow_depth_cm')!.verdict).toBe('disagree');
    const otherMonth = reconcileLeg('L1', [12], [record('Expect a 300 cm base this month')], facts());
    expect(otherMonth.comparisons.find((c) => c.kind === 'snow_depth_cm')!.verdict).toBe('no_dataset_value');
  });

  it('keeps older research alongside newer, and changes none of it', () => {
    const recs = [record('2600m base', '2027-01-10'), record('2900m base', '2026-11-01')];
    const before = JSON.stringify(recs);
    const r = reconcileLeg('L1', [2], recs, facts());
    expect(r.comparisons[0].research.map((c) => c.as_of)).toEqual(['2027-01-10', '2026-11-01']);
    expect(JSON.stringify(recs)).toBe(before);
  });

  it('warns when the dataset resort\'s location is suspect', () => {
    const r = reconcileLeg('L1', [2], [], facts({ resort: { ...facts().resort, location_suspect: true } }));
    expect(r.warnings[0]).toMatch(/location_suspect/);
  });
});

describe('trip state, read-only', () => {
  it('finds the ski legs by their days, not their names', () => {
    expect(skiLegs(openTrip('trip-learn-french-and-ski')).map((l) => l.leg_id)).toEqual([
      'L2-val-thorens-ucpa', 'L3-tignes-ucpa', 'L6-chamonix-ucpa',
    ]);
    expect(skiLegs(openTrip('trip-mount-baker'))).toEqual([]);
  });

  it('lists research newest first without dropping older records', () => {
    const recs = legResearch(openTrip('trip-learn-french-and-ski'), 'L2-val-thorens-ucpa', 'conditions:temperature');
    expect(recs.map((r) => r.as_of)).toEqual(['2026-09-16', '2026-09-11']);
  });

  it('cannot write to the store it opens', () => {
    expect(() => openTrip('trip-mount-baker').store.flush()).toThrow(/read-only/);
  });
});

const realWarehouse = existsSync(WAREHOUSE_FILE);

describe.skipIf(!realWarehouse)('the French trip against the real warehouse (run data:load and data:transform first)', () => {
  it('matches Val Thorens and Tignes, leaves Chamonix unresolved, and leaves state/ untouched', async () => {
    const file = 'state/trip-learn-french-and-ski.json';
    const bytes = readFileSync(file);
    const wh = await openWarehouse(WAREHOUSE_FILE, true);
    try {
      const legs = await skiLegData(wh.conn, 'trip-learn-french-and-ski');
      const byLeg = Object.fromEntries(legs.map((l) => [l.leg_id, l]));
      expect(byLeg['L2-val-thorens-ucpa'].match).toMatchObject({ status: 'matched', resort_id: 74 });
      expect(byLeg['L3-tignes-ucpa'].match).toMatchObject({ status: 'matched', resort_id: 57 });
      expect(byLeg['L6-chamonix-ucpa'].match.status).toBe('unresolved');
      const vt = byLeg['L2-val-thorens-ucpa'].conditions!;
      expect(vt.disagreements).toEqual([]);
      expect(vt.not_comparable.map((d) => d.quantity)).toEqual(['base elevation (m)']);
      expect(vt.not_comparable[0].why).toBe('ski area lowest lift vs village elevation');
      expect(vt.comparisons.find((c) => c.quantity === 'top elevation (m)')!.verdict).toBe('agree');
      const [{ n }] = await query<{ n: number }>(wh.conn, 'SELECT count(*)::INTEGER AS n FROM gold.dim_resort WHERE resort_id = 74');
      expect(n).toBe(1);
    } finally {
      wh.close();
    }
    expect(readFileSync(file).equals(bytes)).toBe(true);
  });
});
