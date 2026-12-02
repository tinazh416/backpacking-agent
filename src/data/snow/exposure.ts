/**
 * Snow exposure for one ski leg: where the snow line sits in the leg's months,
 * and which of the leg's days are on snow. Gold tables and trip state only;
 * no model.
 *
 * Two methods, in order of preference:
 *
 *   base_depth      the resort reports a base depth for that calendar month
 *                   (median over 2009-2017) above zero, so snow reaches its
 *                   lowest point. The snow line is AT OR BELOW lowest_point_m.
 *                   The file does not say where the depth is measured, which
 *                   is why this is 0.7 and not higher.
 *   cover_estimate  otherwise, snow cover % for the resort's grid cell in
 *                   that month (2022), spread over the resort's band:
 *                   line = highest - cover% x (highest - lowest), clamped to
 *                   the band. The cell's terrain is not the resort's, so this
 *                   is an estimate at 0.3, and it is labelled one.
 *
 * Missing data is no result, never a guess: no resort match, a resort flagged
 * location_suspect, or a month that is not in snow.csv (gold's 0% fill is a
 * rule for charts, not evidence of bare ground) all produce nothing.
 */

import type { CoverageCell } from '../coverage.js';

export const SNOW_CONFIDENCE = { base_depth: 0.7, cover_estimate: 0.3 } as const;
export type SnowMethod = keyof typeof SNOW_CONFIDENCE;

export interface MonthSnow {
  month: number;
  method: SnowMethod;
  /** For base_depth an upper bound (the lowest point); for cover_estimate the estimate. */
  snow_line_m: number;
  bound: 'at_or_below' | 'estimate';
  confidence: number;
  basis: string;
  village_vs_line: 'above' | 'below' | 'unknown';
  day_ids: string[];
}

export interface DaySnow {
  day_id: string;
  date: string;
  month: number;
  ski_day: boolean;
  /** Whether this day is spent on snow. Ski days are on the pistes; other days are in the village. */
  on_snow: 'yes' | 'likely' | 'no' | 'unknown';
  coverage: 'gap' | 'provided_on_site' | 'covered' | 'no_needs';
  gap_slots: string[];
}

export interface LegSnowInput {
  leg_id: string;
  location: string;
  days: { day_id: string; date: string; ski_day: boolean }[];
  resort: { resort_id: number; resort_name: string; lowest_point_m: number | null; highest_point_m: number | null;
    grid_cell_id: string; location_suspect: boolean;
    /** dim_resort's coordinates: where the terrain around the resort is taken from. */
    latitude?: number; longitude?: number } | null;
  cover: { month: number; snow_cover_pct: number; cover_basis: string }[];
  base_by_month: { month: number; base_depth_median_cm: number | null; reported_days: number }[];
  cells: CoverageCell[];
}

export interface LegSnowExposure {
  leg_id: string;
  location: string;
  resort: LegSnowInput['resort'];
  village_m: number | null;
  months: MonthSnow[];
  /** Why a month, or the whole leg, has no result. */
  no_result: string[];
  days: DaySnow[];
}

/** The village elevation L1 wrote into the location ("(2300m)", "~1035m"). Null when it wrote none. */
export function villageElevation(location: string): number | null {
  const m = /~?(\d{1,2},\d{3}|\d{3,4})\s?m\b/.exec(location);
  return m ? Number(m[1].replace(',', '')) : null;
}

const MONTH = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export function computeLegSnow(input: LegSnowInput): LegSnowExposure {
  const village_m = villageElevation(input.location);
  const no_result: string[] = [];
  const months: MonthSnow[] = [];
  const r = input.resort;
  const monthsOfLeg = [...new Set(input.days.map((d) => Number(d.date.slice(5, 7))))];

  if (!r) no_result.push('no resort matched this leg, so there is no dataset to read');
  else if (r.location_suspect) no_result.push(`dim_resort ${r.resort_id} is location_suspect: its coordinates, and so its snow cover, may be for another place`);
  else if (r.lowest_point_m === null || r.highest_point_m === null) no_result.push(`dim_resort ${r.resort_id} has no elevation band`);
  else {
    const lo = r.lowest_point_m, hi = r.highest_point_m;
    for (const month of monthsOfLeg) {
      const day_ids = input.days.filter((d) => Number(d.date.slice(5, 7)) === month).map((d) => d.day_id);
      const base = input.base_by_month.find((b) => b.month === month);
      const cover = input.cover.find((c) => c.month === month && c.cover_basis === 'reported');
      let m: Omit<MonthSnow, 'village_vs_line' | 'day_ids'> | null = null;
      if (base && base.base_depth_median_cm !== null && base.base_depth_median_cm > 0) {
        m = { month, method: 'base_depth', snow_line_m: lo, bound: 'at_or_below', confidence: SNOW_CONFIDENCE.base_depth,
          basis: `median reported base depth ${base.base_depth_median_cm} cm over ${base.reported_days} reported ${MONTH[month - 1]} days, 2009-2017` };
      } else if (cover) {
        const line = Math.round(Math.min(hi, Math.max(lo, hi - (cover.snow_cover_pct / 100) * (hi - lo))));
        m = { month, method: 'cover_estimate', snow_line_m: line, bound: 'estimate', confidence: SNOW_CONFIDENCE.cover_estimate,
          basis: `${cover.snow_cover_pct}% snow cover in grid cell ${r.grid_cell_id}, ${MONTH[month - 1]} 2022, spread over the ${lo}-${hi} m band` };
      } else {
        no_result.push(`${MONTH[month - 1]}: no reported base depth and no snow-cover row in snow.csv`);
      }
      if (m) {
        const village_vs_line = village_m === null ? 'unknown' : village_m >= m.snow_line_m ? 'above' : m.bound === 'at_or_below' ? 'unknown' : 'below';
        months.push({ ...m, village_vs_line, day_ids });
      }
    }
  }

  const days: DaySnow[] = input.days.map((d) => {
    const month = Number(d.date.slice(5, 7));
    const ms = months.find((x) => x.month === month);
    const cells = input.cells.filter((c) => c.day_id === d.day_id);
    const gaps = cells.filter((c) => c.status === 'gap').map((c) => c.slot);
    const on_snow: DaySnow['on_snow'] = !ms ? 'unknown'
      : d.ski_day ? 'yes'
      : ms.village_vs_line === 'above' ? (ms.method === 'base_depth' ? 'yes' : 'likely')
      : ms.village_vs_line === 'below' ? 'no' : 'unknown';
    return {
      day_id: d.day_id, date: d.date, month, ski_day: d.ski_day, on_snow,
      coverage: cells.length === 0 ? 'no_needs' : gaps.length ? 'gap'
        : cells.some((c) => c.status === 'provided_on_site') ? 'provided_on_site' : 'covered',
      gap_slots: gaps,
    };
  });

  return { leg_id: input.leg_id, location: input.location, resort: r, village_m, months, no_result, days };
}
