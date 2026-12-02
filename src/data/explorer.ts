/**
 * The interactive 3D explorer's data: one stop per trip day, and for each ski
 * leg what there is to draw.
 *
 * Nothing here is computed for the explorer alone:
 *
 *   stops   computeCoverage's days and cells -- the coverage grid's own -- so
 *           a day's panel and the grid cannot disagree
 *   legs    get_snow_exposure per ski leg, and terrainFor() over the tiles on
 *           disk: the same two functions the Blender scene is exported from,
 *           with a coarser grid for the browser
 *
 * What a leg draws is decided here, once, and said in words:
 *
 *   terrain      real heights around the matched resort
 *   schematic    a matched resort with no usable terrain: its lowest-to-highest
 *                band from dim_resort, labelled as a schematic, with the reason
 *   unmatched    no resort matched: nothing is drawn
 *   unavailable  nothing can be said (warehouse not built, or a matched resort
 *                with neither terrain nor an elevation band): nothing is drawn
 *
 * A leg that is not a ski leg has no scene at all; its days show the leg name.
 */

import { getSnowExposure } from '../mcp/tools-data.js';
import { ToolError, firstLine, type McpContext } from '../mcp/context.js';
import type { EquipmentSlot } from '../types.js';
import { computeCoverage, type Coverage, type CoverageCell } from './coverage.js';
import { SKI_ACTIVITIES, openTrip, skiLegs } from './trips.js';
import { VERTICAL_EXAGGERATION, terrainFor, type ContourLevel, type LegTerrain } from './snow/scene.js';
import { TERRAIN_ATTRIBUTION } from './terrain/card.js';

type Exposure = Awaited<ReturnType<typeof getSnowExposure>>;

/** Samples per side sent to the browser: 101 over 10 km is one height every 100 m. */
export const EXPLORER_GRID_N = 101;

/** A need on one day. `short` is matched that day, but fewer owned than the trip needs. */
export type NeedStatus = 'gap' | 'short' | 'matched' | 'provided_on_site';
/** A day's marker colour: the worst of its needs. `none` is a day with no needs on file. */
export type DayStatus = NeedStatus | 'none';

export interface ExplorerNeed {
  slot: EquipmentSlot;
  display: string;
  status: NeedStatus;
  necessity: string | null;
  rationale: string;
  low_confidence: boolean;
  items: { item_id: string; rationale: string }[];
  shortfall: number | null;
  required: number | null;
  recommendation: string | null;
  /** The stage that wrote the need, and the one that marked it matched or not. */
  need_stage: string;
  status_stage: string | null;
}

export interface ExplorerStop {
  index: number;
  day_id: string;
  date: string;
  month: number;
  leg_id: string;
  leg_label: string;
  /** The leg has at least one lift-served ski day, so it has a scene. */
  ski_leg: boolean;
  /** This day is itself a lift-served ski day. */
  ski_day: boolean;
  status: DayStatus;
  needs: ExplorerNeed[];
}

export interface SnowLevel extends ContourLevel {
  month: number;
  estimated: boolean;
  basis: string;
}

interface Resort { resort_id: number; resort_name: string; lowest_point_m: number | null; highest_point_m: number | null }

export type LegScene =
  | {
      kind: 'terrain';
      resort: Resort;
      grid: { n: number; half_m: number; cell_m: number; heights: number[]; min_m: number; max_m: number; center_m: number };
      snow: SnowLevel[];
      village: ContourLevel | null;
      lowest_lift: ContourLevel | null;
      highest_lift: ContourLevel | null;
    }
  | {
      kind: 'schematic';
      resort: Resort;
      /** Why there is no terrain. */
      reason: string;
      lowest_m: number;
      highest_m: number;
      village_m: number | null;
      snow: { month: number; level_m: number; estimated: boolean; basis: string }[];
    }
  | { kind: 'unmatched'; reason: string }
  | { kind: 'unavailable'; reason: string };

export interface ExplorerLeg {
  leg_id: string;
  label: string;
  /** Null for a leg with no lift-served ski day: nothing to draw, by design. */
  scene: LegScene | null;
  /** Months of the leg with no snow line, and why. */
  no_snow_line: string[];
}

export interface Explorer {
  trip_id: string;
  vertical_exaggeration: number;
  stops: ExplorerStop[];
  legs: ExplorerLeg[];
  /** computeCoverage's own list of what is missing for the days' needs to be complete. */
  missing: string[];
  terrain_attribution: string[];
  source: string;
}

const STATUS_RANK: NeedStatus[] = ['gap', 'short', 'matched', 'provided_on_site'];

function needStatus(c: CoverageCell): NeedStatus {
  return c.status === 'matched' && (c.shortfall ?? 0) > 0 ? 'short' : c.status;
}

/**
 * One stop per trip day, in date order, each carrying its needs from the
 * coverage cells. `skiLegIds` and `skiDayIds` say which legs have a scene and
 * which days are lift-served.
 */
export function explorerStops(cov: Coverage, skiLegIds: ReadonlySet<string>, skiDayIds: ReadonlySet<string>): ExplorerStop[] {
  const display = new Map(cov.slots.map((s) => [s.slot, s.display]));
  const order = new Map(cov.slots.map((s, i) => [s.slot, i]));
  const label = new Map(cov.legs.map((l) => [l.leg_id, l.label]));
  return cov.days.map((d, index) => {
    const needs: ExplorerNeed[] = cov.cells.filter((c) => c.day_id === d.day_id).map((c) => ({
      slot: c.slot, display: display.get(c.slot) ?? c.slot, status: needStatus(c),
      necessity: c.necessity, rationale: c.rationale, low_confidence: c.low_confidence, items: c.items,
      shortfall: c.shortfall, required: c.required, recommendation: c.recommendation,
      need_stage: c.need_written_by.stage, status_stage: c.status_written_by?.stage ?? null,
    })).sort((a, b) => STATUS_RANK.indexOf(a.status) - STATUS_RANK.indexOf(b.status)
      || (order.get(a.slot) ?? 0) - (order.get(b.slot) ?? 0));
    return {
      index, day_id: d.day_id, date: d.date, month: Number(d.date.slice(5, 7)),
      leg_id: d.leg_id, leg_label: label.get(d.leg_id) ?? d.leg_id,
      ski_leg: skiLegIds.has(d.leg_id), ski_day: skiDayIds.has(d.day_id),
      status: needs[0]?.status ?? 'none', needs,
    };
  });
}

/** What a ski leg draws, from its exposure and its terrain. */
export function legScene(exp: Exposure, terrain: LegTerrain): LegScene {
  const r = exp.resort;
  if (!r) return { kind: 'unmatched', reason: exp.no_finding_because[0] ?? 'no resort matched this leg' };
  const resort: Resort = { resort_id: r.resort_id, resort_name: r.resort_name, lowest_point_m: r.lowest_point_m, highest_point_m: r.highest_point_m };
  if (terrain.status === 'ok') {
    const g = terrain.grid;
    return {
      kind: 'terrain', resort,
      grid: { n: g.n, half_m: g.half_m, cell_m: g.cell_m, heights: g.heights, min_m: g.min_m, max_m: g.max_m, center_m: g.center_m },
      snow: terrain.snow.map((s) => ({ ...s, basis: exp.snow_line.find((m) => m.month === s.month)?.basis ?? '' })),
      village: terrain.village, lowest_lift: terrain.lowest_lift, highest_lift: terrain.highest_lift,
    };
  }
  if (r.lowest_point_m === null || r.highest_point_m === null) {
    return { kind: 'unavailable', reason: `${r.resort_name} is matched, but ${terrain.reason}, and dim_resort has no elevation band to draw a schematic from` };
  }
  return {
    kind: 'schematic', resort, reason: terrain.reason,
    lowest_m: r.lowest_point_m, highest_m: r.highest_point_m, village_m: exp.village_m,
    snow: exp.snow_line.map((m) => ({ month: m.month, level_m: m.snow_line_m, estimated: m.estimated, basis: m.basis })),
  };
}

export async function buildExplorer(ctx: McpContext, tripId: string, terrainDir?: string): Promise<Explorer> {
  const trip = openTrip(tripId, ctx.stateDir);
  const cov = computeCoverage(trip);
  const ski = skiLegs(trip);
  const skiIds = new Set(ski.map((l) => l.leg_id));
  const skiDays = new Set(trip.days.filter((d) => d.activity_type.some((a) => SKI_ACTIVITIES.has(a))).map((d) => d.day_id));

  const scenes = new Map<string, { scene: LegScene; no_snow_line: string[] }>();
  for (const leg of ski) {
    try {
      const exp = await getSnowExposure(ctx, { tripId, legId: leg.leg_id });
      scenes.set(leg.leg_id, { scene: legScene(exp, terrainFor(exp, terrainDir, EXPLORER_GRID_N)), no_snow_line: exp.resort ? exp.no_finding_because : [] });
    } catch (err) {
      // A ToolError's message is the whole answer (warehouse not built, and how
      // to build it). Anything else is still said rather than drawn around.
      const reason = err instanceof ToolError ? err.message : `snow exposure could not be computed (${firstLine(err)})`;
      scenes.set(leg.leg_id, { scene: { kind: 'unavailable', reason }, no_snow_line: [] });
    }
  }

  return {
    trip_id: tripId,
    vertical_exaggeration: VERTICAL_EXAGGERATION,
    stops: explorerStops(cov, skiIds, skiDays),
    legs: cov.legs.map((l) => ({
      leg_id: l.leg_id, label: l.label,
      scene: scenes.get(l.leg_id)?.scene ?? null,
      no_snow_line: scenes.get(l.leg_id)?.no_snow_line ?? [],
    })),
    missing: cov.missing,
    terrain_attribution: TERRAIN_ATTRIBUTION,
    source: 'stops and needs from computeCoverage (src/data/coverage.ts); snow lines from get_snow_exposure (src/mcp/tools-data.ts); heights from AWS Terrain Tiles on disk (src/data/terrain/tiles.ts)',
  };
}
