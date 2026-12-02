/**
 * Multi-source reconciliation: put a leg's L2 conditions research next to what
 * the datasets say, and name where they disagree.
 *
 * Read-only on both sides. Research is never edited, re-ranked or dropped, and
 * neither side is declared right: a disagreement is reported with both values
 * and their provenance, and the person decides. Pure function; the caller
 * supplies the research records and the dataset facts.
 */

import type { ResearchRecord } from '../trips.js';
import type { ResortFacts } from './dataset.js';
import { extractClaims, type ClaimKind, type Position } from './claims.js';

/** How far apart two numbers can be and still agree. */
export const TOLERANCE = { elevation_m: 150 } as const;

export interface ResearchClaim {
  value: number;
  position: Position | null;
  excerpt: string;
  topic: string;
  as_of: string;
  confidence: number;
  research_key: string;
}

export interface Comparison {
  quantity: string;
  kind: ClaimKind;
  position: Position;
  dataset: { value: number | string | null; field: string; source: string; note?: string };
  research: ResearchClaim[];
  verdict: 'agree' | 'disagree' | 'no_research' | 'no_dataset_value';
  why: string;
}

export interface LegConditions {
  leg_id: string;
  months: number[];
  comparisons: Comparison[];
  disagreements: Comparison[];
  /** Numbers found in research that have no position word, so were not compared. */
  uncompared_claims: (ResearchClaim & { kind: ClaimKind })[];
  warnings: string[];
}

export function claimsFrom(records: ResearchRecord[]): (ResearchClaim & { kind: ClaimKind })[] {
  return records.flatMap((r) =>
    r.findings.flatMap((f) =>
      extractClaims(f.finding).map((c) => ({
        ...c, topic: r.topic, as_of: r.as_of, confidence: f.confidence, research_key: r.key,
      })),
    ),
  );
}

function compare(
  quantity: string, kind: ClaimKind, position: Position,
  dataset: Comparison['dataset'], claims: ResearchClaim[],
  agrees: (v: number) => boolean, describe: string,
): Comparison {
  if (dataset.value === null) {
    return { quantity, kind, position, dataset, research: claims, verdict: 'no_dataset_value', why: `the dataset has no ${describe}` };
  }
  if (claims.length === 0) {
    return { quantity, kind, position, dataset, research: claims, verdict: 'no_research', why: `no research finding states a ${describe}` };
  }
  const off = claims.filter((c) => !agrees(c.value));
  return off.length
    ? { quantity, kind, position, dataset, research: claims, verdict: 'disagree',
        why: `research says ${[...new Set(off.map((c) => c.value))].join(', ')}; dataset says ${dataset.value}` }
    : { quantity, kind, position, dataset, research: claims, verdict: 'agree', why: 'every research figure is within tolerance of the dataset' };
}

export function reconcileLeg(
  legId: string, months: number[], research: ResearchRecord[], facts: ResortFacts,
): LegConditions {
  const all = claimsFrom(research);
  const pick = (kind: ClaimKind, position: Position) => all.filter((c) => c.kind === kind && c.position === position);
  const r = facts.resort;
  const warnings: string[] = [];
  if (r.location_suspect) {
    warnings.push(`dim_resort ${r.resort_id} is flagged location_suspect: its grid cell ${r.grid_cell_id} never has snow cover, so its coordinates, and the snow cover below, may be for the wrong place`);
  }

  const comparisons: Comparison[] = [
    compare('base elevation (m)', 'elevation_m', 'base',
      { value: r.lowest_point_m, field: 'dim_resort.lowest_point_m', source: 'ski-resorts',
        note: 'lowest lift-served point of the whole ski area as listed, which can be far below the village' },
      pick('elevation_m', 'base'), (v) => Math.abs(v - (r.lowest_point_m ?? 0)) <= TOLERANCE.elevation_m, 'base elevation'),
    compare('top elevation (m)', 'elevation_m', 'top',
      { value: r.highest_point_m, field: 'dim_resort.highest_point_m', source: 'ski-resorts' },
      pick('elevation_m', 'top'), (v) => Math.abs(v - (r.highest_point_m ?? 0)) <= TOLERANCE.elevation_m, 'top elevation'),
  ];

  const inMonths = facts.snowfall_by_month.filter((m) => months.includes(m.month));
  const p10 = inMonths.map((m) => m.base_depth_p10_cm).filter((v): v is number => v !== null);
  const p90 = inMonths.map((m) => m.base_depth_p90_cm).filter((v): v is number => v !== null);
  const range = p10.length && p90.length ? { lo: Math.min(...p10), hi: Math.max(...p90) } : null;
  comparisons.push(
    compare('base snow depth (cm)', 'snow_depth_cm', 'base',
      { value: range ? `${range.lo}-${range.hi}` : null, field: 'fact_snowfall_daily.base_depth_cm, p10-p90 for the leg\'s months',
        source: 'resort-daily-snowfall',
        note: facts.snowfall_by_month.length ? `${inMonths.reduce((n, m) => n + m.seasons, 0)} season-months of data, 2009-2017` : 'this resort has no daily snowfall file' },
      pick('snow_depth_cm', 'base'), (v) => !!range && v >= range.lo && v <= range.hi, 'base snow depth for these months'),
  );

  return {
    leg_id: legId,
    months,
    comparisons,
    disagreements: comparisons.filter((c) => c.verdict === 'disagree'),
    uncompared_claims: all.filter((c) => c.position === null),
    warnings,
  };
}
