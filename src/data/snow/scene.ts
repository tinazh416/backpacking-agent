/**
 * The 3D scene's input. Two sources, kept apart in the JSON:
 *
 *   legs[i]          get_snow_exposure for each ski leg, unchanged
 *   terrain[leg_id]  heights and contours from the AWS terrain tiles on disk,
 *                    or { status: 'unavailable', reason } -- the scene then
 *                    draws the schematic and says why. Never a fake surface.
 *
 * plus two things read off the coverage grid's own cells (computeCoverage),
 * narrowed to the days the tool marks as ski days:
 *
 *   headline          what the trip is missing on its ski days, from
 *                     summarizeCoverage -- the coverage page's summary
 *   ski_day_coverage  per leg, every capability those days need, as gap,
 *                     covered or provided on site
 */

import { getSnowExposure } from '../../mcp/tools-data.js';
import type { McpContext } from '../../mcp/context.js';
import type { EquipmentSlot } from '../../types.js';
import { computeCoverage, summarizeCoverage, type Coverage, type MissingItem } from '../coverage.js';
import { openTrip, skiLegs } from '../trips.js';
import { buildGrid, contour, type TerrainGrid } from '../terrain/tiles.js';
import { TERRAIN_ATTRIBUTION } from '../terrain/card.js';

type Exposure = Awaited<ReturnType<typeof getSnowExposure>>;

export interface ContourLevel { level_m: number; segments: [number, number, number, number][]; note: string }

export type LegTerrain =
  | {
      status: 'ok';
      grid: TerrainGrid;
      vertical_exaggeration: number;
      snow: (ContourLevel & { month: number; estimated: boolean })[];
      /** The level the terrain is shaded white above: the highest of the leg's monthly snow lines. */
      white_above_m: number | null;
      village: ContourLevel | null;
      lowest_lift: ContourLevel | null;
      highest_lift: ContourLevel | null;
    }
  | { status: 'unavailable'; reason: string };

export const VERTICAL_EXAGGERATION = 1.5;

function level(g: TerrainGrid, m: number, what: string): ContourLevel {
  const segments = contour(g, m);
  const note = segments.length ? `${what} ${m} m`
    : m < g.min_m ? `${what} ${m} m is below this whole 10 km area (lowest ground ${Math.round(g.min_m)} m)`
    : `${what} ${m} m is above this whole 10 km area (highest ground ${Math.round(g.max_m)} m)`;
  return { level_m: m, segments, note };
}

/** `n` is samples per side: 161 for the Blender scene, fewer for the browser. */
export function terrainFor(exp: Exposure, terrainDir?: string, n = 161): LegTerrain {
  const r = exp.resort;
  if (!r) return { status: 'unavailable', reason: 'no resort matched this leg' };
  if (r.latitude === undefined || r.longitude === undefined) return { status: 'unavailable', reason: 'dim_resort has no coordinates for this resort' };
  if (r.location_suspect) return { status: 'unavailable', reason: 'dim_resort coordinates are flagged location_suspect; terrain there would be the wrong place' };
  const built = buildGrid(r.latitude, r.longitude, 5000, n, terrainDir);
  if ('missing' in built) {
    return { status: 'unavailable', reason: `terrain tiles not on disk (${built.missing.join(', ')}); run npm run terrain:fetch` };
  }
  const g = built.grid;
  const snow = exp.snow_line.map((m) => ({
    ...level(g, m.snow_line_m, `${['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][m.month - 1]} snow line${m.estimated ? ' (estimate)' : ''}`),
    month: m.month, estimated: m.estimated,
  }));
  return {
    status: 'ok',
    grid: g,
    vertical_exaggeration: VERTICAL_EXAGGERATION,
    snow,
    white_above_m: exp.snow_line.length ? Math.max(...exp.snow_line.map((m) => m.snow_line_m)) : null,
    village: exp.village_m === null ? null : level(g, exp.village_m, 'village level (from the itinerary)'),
    lowest_lift: r.lowest_point_m === null ? null : level(g, r.lowest_point_m, 'lowest lift point'),
    highest_lift: r.highest_point_m === null ? null : level(g, r.highest_point_m, 'highest lift point'),
  };
}

/** One tile in a leg's strip: a capability the leg's ski days need, and how it is answered. */
export interface SkiNeed { slot: EquipmentSlot; display: string; status: 'gap' | 'covered' | 'provided_on_site' }

export interface LegSkiCoverage {
  /** The coverage page's name for the leg ("UCPA Val Thorens"). */
  label: string;
  ski_days: number;
  /** Gaps first, then covered, then provided on site; vocabulary order within each. */
  needs: SkiNeed[];
  counts: Record<SkiNeed['status'], number>;
}

export interface SceneHeadline {
  text: string;
  /** Smaller lines under the headline: quantities short, and the open question. */
  sub: string[];
  ski_days: number;
  /** summarizeCoverage over the ski days' cells: the coverage page's summary, narrowed to those days. */
  items: MissingItem[];
  open_questions: string[];
}

const STATUS_ORDER: SkiNeed['status'][] = ['gap', 'covered', 'provided_on_site'];

/** The coverage grid's cells, narrowed to the days the tool marks as ski days. */
function skiCells(cov: Coverage, legs: Exposure[]): Coverage {
  const ski = new Set(legs.flatMap((l) => l.days.filter((d) => d.ski_day).map((d) => d.day_id)));
  return { ...cov, cells: cov.cells.filter((c) => ski.has(c.day_id)) };
}

/**
 * What the trip is missing on its ski days. The items are summarizeCoverage's
 * -- the function behind the coverage page's summary -- run over the same
 * cells, narrowed to ski days, so the scene and that page cannot disagree.
 */
export function headline(cov: Coverage, legs: Exposure[]): SceneHeadline {
  const open = legs.flatMap((l) => l.open_questions.map((q) => q.key));
  const ski_days = legs.reduce((n, l) => n + l.days.filter((d) => d.ski_day).length, 0);
  const sub = open.length ? ['Open question: grip on village ice.'] : [];
  if (cov.missing.length) {
    return { text: `Cannot say what the ski days are missing: ${cov.missing.join('; ')}.`, sub, ski_days, items: [], open_questions: open };
  }
  const items = summarizeCoverage(skiCells(cov, legs));
  const short = items.filter((m) => m.kind === 'short');
  // One sentence per day count, most days first: summarizeCoverage's order.
  const byDays = new Map<number, string[]>();
  for (const m of items.filter((x) => x.kind === 'gap')) byDays.set(m.days, [...(byDays.get(m.days) ?? []), m.display]);
  const dayWord = ski_days === 1 ? 'ski day' : 'ski days';
  const parts = [...byDays].map(([days, names]) =>
    `Missing on ${days === ski_days ? `all ${ski_days}` : `${days} of the ${ski_days}`} ${dayWord}: ${names.join(', ')}.`);
  if (short.length) {
    sub.unshift(`Owned but too few for the trip: ${short.map((m) => m.display).join(', ')}.`);
  }
  const text = parts.join(' ') || (ski_days ? `Nothing is missing on the ${ski_days} ${dayWord}.` : 'This trip has no ski days.');
  return { text, sub, ski_days, items, open_questions: open };
}

/** Per ski leg: every capability its ski days need, as gap, covered or provided on site. */
export function skiDayCoverage(cov: Coverage, legs: Exposure[]): Record<string, LegSkiCoverage> {
  const cells = skiCells(cov, legs).cells;
  return Object.fromEntries(legs.map((l) => {
    const mine = cells.filter((c) => c.leg_id === l.leg_id);
    const needs: SkiNeed[] = cov.slots.flatMap((s) => {
      const cs = mine.filter((c) => c.slot === s.slot);
      if (cs.length === 0) return [];
      const status: SkiNeed['status'] = cs.some((c) => c.status === 'gap') ? 'gap'
        : cs.some((c) => c.status === 'provided_on_site') ? 'provided_on_site' : 'covered';
      return [{ slot: s.slot, display: s.display, status }];
    }).sort((a, b) => STATUS_ORDER.indexOf(a.status) - STATUS_ORDER.indexOf(b.status));
    const counts = { gap: 0, covered: 0, provided_on_site: 0 };
    for (const n of needs) counts[n.status]++;
    return [l.leg_id, {
      label: cov.legs.find((x) => x.leg_id === l.leg_id)?.label ?? l.leg_id,
      ski_days: l.days.filter((d) => d.ski_day).length,
      needs, counts,
    }];
  }));
}

export async function buildScene(ctx: McpContext, tripId: string, terrainDir?: string) {
  const legs: Exposure[] = [];
  const trip = openTrip(tripId, ctx.stateDir);
  const cov = computeCoverage(trip);
  for (const leg of skiLegs(trip)) {
    legs.push(await getSnowExposure(ctx, { tripId, legId: leg.leg_id }));
  }
  return {
    trip_id: tripId,
    generated_at: new Date().toISOString(),
    source: 'get_snow_exposure (src/mcp/tools-data.ts), one call per ski leg; terrain from AWS Terrain Tiles on disk; headline and ski_day_coverage from computeCoverage (src/data/coverage.ts)',
    headline: headline(cov, legs),
    ski_day_coverage: skiDayCoverage(cov, legs),
    legs,
    terrain: Object.fromEntries(legs.map((l) => [l.leg_id, terrainFor(l, terrainDir)])),
    terrain_attribution: TERRAIN_ATTRIBUTION,
  };
}
