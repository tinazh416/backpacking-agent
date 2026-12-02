/**
 * The 3D scene's input. Two sources, kept apart in the JSON:
 *
 *   legs[i]          get_snow_exposure for each ski leg, unchanged
 *   terrain[leg_id]  heights and contours from the AWS terrain tiles on disk,
 *                    or { status: 'unavailable', reason } -- the scene then
 *                    draws the schematic and says why. Never a fake surface.
 *
 * plus a headline computed from the tool's data: what the trip is missing on
 * the days it is on snow.
 */

import { getSnowExposure } from '../../mcp/tools-data.js';
import type { McpContext } from '../../mcp/context.js';
import { SLOT_DEFS, type EquipmentSlot } from '../../types.js';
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

export function terrainFor(exp: Exposure, terrainDir?: string): LegTerrain {
  const r = exp.resort;
  if (!r) return { status: 'unavailable', reason: 'no resort matched this leg' };
  if (r.latitude === undefined || r.longitude === undefined) return { status: 'unavailable', reason: 'dim_resort has no coordinates for this resort' };
  if (r.location_suspect) return { status: 'unavailable', reason: 'dim_resort coordinates are flagged location_suspect; terrain there would be the wrong place' };
  const built = buildGrid(r.latitude, r.longitude, 5000, 161, terrainDir);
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

/** What the trip is missing on the days it is on snow, from the tool's own day records. */
export function headline(legs: Exposure[]): { text: string; slots: string[]; open_questions: string[] } {
  const slots = [...new Set(legs.flatMap((l) => l.days.filter((d) => d.on_snow === 'yes' || d.on_snow === 'likely').flatMap((d) => d.gap_slots)))].sort();
  const open = legs.flatMap((l) => l.open_questions.map((q) => q.key));
  const labels = slots.map((s) => SLOT_DEFS[s as EquipmentSlot]?.label ?? s);
  const parts = [];
  if (labels.length) parts.push(`On its snow days this trip has nothing for: ${labels.join(', ')}.`);
  if (open.length) parts.push('No capability covers grip on village ice (open question).');
  return { text: parts.join(' ') || 'Nothing is missing on the days this trip is on snow.', slots, open_questions: open };
}

export async function buildScene(ctx: McpContext, tripId: string, terrainDir?: string) {
  const legs: Exposure[] = [];
  for (const leg of skiLegs(openTrip(tripId, ctx.stateDir))) {
    legs.push(await getSnowExposure(ctx, { tripId, legId: leg.leg_id }));
  }
  return {
    trip_id: tripId,
    generated_at: new Date().toISOString(),
    source: 'get_snow_exposure (src/mcp/tools-data.ts), one call per ski leg; terrain from AWS Terrain Tiles on disk',
    headline: headline(legs),
    legs,
    terrain: Object.fromEntries(legs.map((l) => [l.leg_id, terrainFor(l, terrainDir)])),
    terrain_attribution: TERRAIN_ATTRIBUTION,
  };
}
