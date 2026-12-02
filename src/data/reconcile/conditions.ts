/**
 * Multi-source reconciliation: put a leg's L2 conditions research next to what
 * the datasets say, and name where they disagree.
 *
 * Read-only on both sides. Research is never edited, re-ranked or dropped, and
 * neither side is declared right: a disagreement is reported with both values
 * and their provenance, and the person decides. Pure function; the caller
 * supplies the research records and the dataset facts.
 *
 * Only like-for-like figures are compared. Each dataset field says what it
 * measures and each research claim says what it refers to; a row whose
 * research all measures something else ("ski area lowest lift vs village
 * elevation") is `not_comparable`, never `disagree`. The web page, the
 * get_conditions tool, readiness and the snow findings all read this verdict.
 */

import type { ResearchRecord } from '../trips.js';
import type { ResortFacts } from './dataset.js';
import { extractClaims, REFERENT_LABEL, type ClaimKind, type Position, type Referent } from './claims.js';

/** How far apart two numbers can be and still agree. */
export const TOLERANCE = { elevation_m: 150 } as const;

export interface ResearchClaim {
  value: number;
  position: Position | null;
  refers_to: Referent | null;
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
  dataset: { value: number | string | null; field: string; source: string; measures: Referent; note?: string };
  research: ResearchClaim[];
  verdict: Verdict;
  /** One line. For not_comparable, the two quantities: "ski area lowest lift vs village elevation". */
  why: string;
}

/** agree / disagree are only ever given for like-for-like values. */
export type Verdict = 'agree' | 'disagree' | 'not_comparable' | 'no_research' | 'no_dataset_value';

export interface LegConditions {
  leg_id: string;
  months: number[];
  comparisons: Comparison[];
  disagreements: Comparison[];
  /** Rows where research states only a different quantity than the dataset field. */
  not_comparable: Comparison[];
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
  const row = { quantity, kind, position, dataset, research: claims };
  if (dataset.value === null) {
    return { ...row, verdict: 'no_dataset_value', why: `the dataset has no ${describe}` };
  }
  if (claims.length === 0) {
    return { ...row, verdict: 'no_research', why: `no research finding states a ${describe}` };
  }
  const like = claims.filter((c) => c.refers_to === dataset.measures);
  const unlike = [...new Set(claims.filter((c) => c.refers_to !== dataset.measures)
    .map((c) => (c.refers_to ? REFERENT_LABEL[c.refers_to] : 'an unstated quantity')))];
  if (like.length === 0) {
    return { ...row, verdict: 'not_comparable', why: `${REFERENT_LABEL[dataset.measures]} vs ${unlike.join(', ')}` };
  }
  const aside = unlike.length ? `; ${unlike.join(', ')} figures not compared` : '';
  const off = like.filter((c) => !agrees(c.value));
  return off.length
    ? { ...row, verdict: 'disagree',
        why: `research says ${[...new Set(off.map((c) => c.value))].join(', ')}; dataset says ${dataset.value}${aside}` }
    : { ...row, verdict: 'agree', why: `every like-for-like research figure is within tolerance of the dataset${aside}` };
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
      { value: r.lowest_point_m, field: 'dim_resort.lowest_point_m', source: 'ski-resorts', measures: 'lowest_lift',
        note: 'lowest lift-served point of the whole ski area as listed, which can be far below the village' },
      pick('elevation_m', 'base'), (v) => Math.abs(v - (r.lowest_point_m ?? 0)) <= TOLERANCE.elevation_m, 'base elevation'),
    compare('top elevation (m)', 'elevation_m', 'top',
      { value: r.highest_point_m, field: 'dim_resort.highest_point_m', source: 'ski-resorts', measures: 'highest_lift' },
      pick('elevation_m', 'top'), (v) => Math.abs(v - (r.highest_point_m ?? 0)) <= TOLERANCE.elevation_m, 'top elevation'),
  ];

  const inMonths = facts.snowfall_by_month.filter((m) => months.includes(m.month));
  const p10 = inMonths.map((m) => m.base_depth_p10_cm).filter((v): v is number => v !== null);
  const p90 = inMonths.map((m) => m.base_depth_p90_cm).filter((v): v is number => v !== null);
  const range = p10.length && p90.length ? { lo: Math.min(...p10), hi: Math.max(...p90) } : null;
  comparisons.push(
    compare('base snow depth (cm)', 'snow_depth_cm', 'base',
      { value: range ? `${range.lo}-${range.hi}` : null, field: 'fact_snowfall_daily.base_depth_cm, p10-p90 for the leg\'s months',
        source: 'resort-daily-snowfall', measures: 'base_snow_depth',
        note: facts.snowfall_by_month.length ? `${inMonths.reduce((n, m) => n + m.seasons, 0)} season-months of data, 2009-2017` : 'this resort has no daily snowfall file' },
      pick('snow_depth_cm', 'base'), (v) => !!range && v >= range.lo && v <= range.hi, 'base snow depth for these months'),
  );

  return {
    leg_id: legId,
    months,
    comparisons,
    disagreements: comparisons.filter((c) => c.verdict === 'disagree'),
    not_comparable: comparisons.filter((c) => c.verdict === 'not_comparable'),
    uncompared_claims: all.filter((c) => c.position === null),
    warnings,
  };
}
