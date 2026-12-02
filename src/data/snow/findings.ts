/**
 * Snow exposure as research findings, in the format L2 writes, so L3 reads them
 * through its ordinary read_research tool.
 *
 * source is "climatology": multi-season and reference-year data is climatology,
 * and RESEARCH_SOURCES is a closed vocabulary. What makes these different from
 * web research is said where L3 can see it (a [dataset: ...] tag at the start
 * of the text, since read_research shows the text and not provenance) and in
 * provenance (file hashes, table, method).
 */

import type { ResearchFinding } from '../../types.js';
import type { LegSnowExposure, MonthSnow } from './exposure.js';

export const SNOW_TOPIC = 'conditions:snow';
export const SNOW_WRITER = 'data:snow-exposure';

export interface SnowHashes {
  resorts_csv: string;
  snow_csv: string;
  /** The resort's daily snowfall file, when it has one. */
  snowfall_csv: { file: string; sha256: string } | null;
}

const MONTH = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const short = (h: string) => h.slice(0, 12);

function text(exp: LegSnowExposure, m: MonthSnow, h: SnowHashes): string {
  const r = exp.resort!;
  const tag = m.method === 'base_depth'
    ? `[dataset: Ski Resorts - Daily Snowfall (license unknown, local use only), ${h.snowfall_csv?.file} sha256 ${short(h.snowfall_csv?.sha256 ?? '')}]`
    : `[dataset: Ski Resorts (CC BY 4.0), snow.csv sha256 ${short(h.snow_csv)}]`;
  const line = m.bound === 'at_or_below'
    ? `Snow line at or below ${m.snow_line_m} m (the lowest lift-served point) in ${MONTH[m.month - 1]}`
    : `Estimated snow line about ${m.snow_line_m} m in ${MONTH[m.month - 1]} (LOW CONFIDENCE estimate)`;
  const village = exp.village_m === null ? 'The leg states no village elevation, so village conditions are not inferred.'
    : m.village_vs_line === 'above' ? `The village at ${exp.village_m} m (from the leg's location) is above this line: expect snow and ice underfoot in the village on ${m.day_ids.join(', ')}, not only on the pistes.`
    : m.village_vs_line === 'below' ? `The village at ${exp.village_m} m is below this line: village streets are likely clear of lying snow on ${m.day_ids.join(', ')}; the pistes are not.`
    : `Whether the village at ${exp.village_m} m is on snow cannot be said from this method.`;
  return `${tag} ${line}, at ${r.resort_name} (${r.lowest_point_m}-${r.highest_point_m} m). Method ${m.method}: ${m.basis}. ${village}`;
}

export function snowFindings(
  exp: LegSnowExposure, hashes: SnowHashes, asOf: string, conflicts: string[],
): { leg_id: string; topic: string; as_of: string; findings: ResearchFinding[] } | null {
  if (exp.months.length === 0) return null;
  const r = exp.resort!;
  return {
    leg_id: exp.leg_id,
    topic: SNOW_TOPIC,
    as_of: asOf,
    findings: exp.months.map((m) => ({
      leg_id: exp.leg_id,
      day_id: null,
      topic: SNOW_TOPIC,
      finding: text(exp, m, hashes),
      source: 'climatology' as const,
      as_of: asOf,
      confidence: m.confidence,
      provenance: [
        `${SNOW_WRITER} (src/data/snow/exposure.ts), method ${m.method}`,
        `gold.dim_resort ${r.resort_id} from kaggle/resorts/resorts.csv sha256 ${hashes.resorts_csv}`,
        m.method === 'base_depth'
          ? `gold.fact_snowfall_daily from ${hashes.snowfall_csv?.file} sha256 ${hashes.snowfall_csv?.sha256}`
          : `gold.resort_snow_cover_monthly cell ${r.grid_cell_id} from kaggle/resorts/snow.csv sha256 ${hashes.snow_csv}`,
      ].join('; '),
      ...(conflicts.length ? { conflicts_with: conflicts } : {}),
    })),
  };
}

/**
 * The capability vocabulary has footwear for cold wet pavement and nothing for
 * grip on packed snow or ice. When the village is on snow, that is a need the
 * vocabulary cannot express, so it becomes an open question rather than a slot.
 */
export function snowQuestion(exp: LegSnowExposure): { question_id: string; statement: string; why_unclassified: string } | null {
  const above = exp.months.filter((m) => m.village_vs_line === 'above');
  if (above.length === 0) return null;
  const days = above.flatMap((m) => m.day_ids);
  return {
    question_id: `snow-underfoot-${exp.leg_id}`,
    statement: `Snow and ice are expected underfoot in the village at ${exp.village_m} m on ${days.join(', ')} (${above.map((m) => `${m.bound === 'estimate' ? 'estimated ' : ''}snow line ${m.bound === 'at_or_below' ? 'at or below ' : 'about '}${m.snow_line_m} m`).join('; ')}). Does walking in the village need grip on packed snow and ice?`,
    why_unclassified: `Raised by ${SNOW_WRITER} from the warehouse, not by the traveller. No capability slot means grip on packed snow or ice: walking_shoes_cold_wet is footwear for cold wet pavement. Acting on it needs either a decision from the traveller or a new slot added to the vocabulary deliberately.`,
  };
}
