/**
 * The explorer's geometry, as plain functions with no three.js and no Node in
 * them, so they run in the browser and in a test.
 *
 * World units are kilometres. East is +x, up is +y, north is -z. Heights are
 * metres above sea level times the vertical exaggeration; nothing is rebased,
 * so two resorts keep their real difference in height.
 */

import type { Explorer, ExplorerStop, LegScene } from '../../../../src/data/explorer.js';

export type Grid = Extract<LegScene, { kind: 'terrain' }>['grid'];

/** Kilometres between the centres of two neighbouring tiles: 10 km of ground and a gap. */
export const SLOT_KM = 14;

/** Height at a point in ground metres from the centre, bilinear between the four samples around it. */
export function heightAt(g: Grid, eastM: number, northM: number): number {
  const clamp = (v: number) => Math.min(g.n - 1, Math.max(0, v));
  const c = clamp((eastM + g.half_m) / g.cell_m), r = clamp((northM + g.half_m) / g.cell_m);
  const c0 = Math.min(g.n - 2, Math.floor(c)), r0 = Math.min(g.n - 2, Math.floor(r));
  const fc = c - c0, fr = r - r0;
  const h = (row: number, col: number) => g.heights[row * g.n + col];
  return (h(r0, c0) * (1 - fc) + h(r0, c0 + 1) * fc) * (1 - fr) + (h(r0 + 1, c0) * (1 - fc) + h(r0 + 1, c0 + 1) * fc) * fr;
}

/**
 * Marching-squares segments joined end to end into polylines, so a dashed
 * line runs along the contour instead of restarting at every 100 m cell.
 * Every segment is used exactly once; none is dropped or bridged.
 */
export function chainSegments(segments: [number, number, number, number][]): [number, number][][] {
  const key = (x: number, y: number) => `${x},${y}`;
  const at = new Map<string, number[]>();
  segments.forEach((s, i) => {
    for (const k of [key(s[0], s[1]), key(s[2], s[3])]) at.set(k, [...(at.get(k) ?? []), i]);
  });
  const used = new Array<boolean>(segments.length).fill(false);
  const lines: [number, number][][] = [];
  const extend = (line: [number, number][], atEnd: boolean) => {
    for (;;) {
      const [x, y] = atEnd ? line[line.length - 1] : line[0];
      const next = (at.get(key(x, y)) ?? []).find((i) => !used[i]);
      if (next === undefined) return;
      used[next] = true;
      const s = segments[next];
      const far: [number, number] = s[0] === x && s[1] === y ? [s[2], s[3]] : [s[0], s[1]];
      if (atEnd) line.push(far); else line.unshift(far);
    }
  };
  segments.forEach((s, i) => {
    if (used[i]) return;
    used[i] = true;
    const line: [number, number][] = [[s[0], s[1]], [s[2], s[3]]];
    extend(line, true);
    extend(line, false);
    lines.push(line);
  });
  return lines;
}

/**
 * Where a leg's day markers stand: in date order on a west-east line through
 * the resort's coordinates, at most 700 m apart and within the middle 6 km.
 * The place on the line is the day's order, not a location -- the itinerary
 * does not say where on the mountain a day is spent.
 */
export function markerEastM(count: number): number[] {
  if (count <= 1) return [0];
  const spacing = Math.min(700, 6000 / (count - 1));
  return Array.from({ length: count }, (_, i) => (i - (count - 1) / 2) * spacing);
}

export interface Placed {
  /** Tile centre on the x axis, in km. */
  x: number;
  scene: Extract<LegScene, { kind: 'terrain' | 'schematic' }>;
  leg_id: string;
  label: string;
  stops: ExplorerStop[];
}

/**
 * The legs that draw something, side by side in trip order. The gap between
 * two tiles is layout, not distance. A leg that draws nothing takes no slot.
 */
export function placeLegs(data: Explorer): Placed[] {
  const out: Placed[] = [];
  for (const leg of data.legs) {
    const s = leg.scene;
    if (!s || (s.kind !== 'terrain' && s.kind !== 'schematic')) continue;
    out.push({ x: out.length * SLOT_KM, scene: s, leg_id: leg.leg_id, label: leg.label, stops: data.stops.filter((d) => d.leg_id === leg.leg_id) });
  }
  return out;
}

/**
 * What the camera looks at for a leg: the resort's coordinates (the middle of
 * its tile) at the height of the ground there, or the middle of a schematic band.
 */
export function viewTarget(p: Placed, exaggeration: number): [number, number, number] {
  const m = p.scene.kind === 'terrain' ? p.scene.grid.center_m : (p.scene.lowest_m + p.scene.highest_m) / 2;
  return [p.x, (m * exaggeration) / 1000, 0];
}

/**
 * The month a tile is shaded for. The slider's month while the slider is on
 * that leg; otherwise the leg's own nearest day -- its first before the leg,
 * its last after -- so a tile is never shaded for a month the leg is not there.
 */
export function tileMonth(p: Placed, stop: ExplorerStop): number {
  if (stop.leg_id === p.leg_id || p.stops.length === 0) return stop.month;
  return stop.index < p.stops[0].index ? p.stops[0].month : p.stops[p.stops.length - 1].month;
}

/** How far a marker's head stands above the ground under it, in km of scene height. */
export const STEM_KM = 0.45;

/** The marker head's position in the world, for one stop of a placed leg. */
export function markerPosition(p: Placed, stop: ExplorerStop, exaggeration: number): [number, number, number] {
  const i = p.stops.findIndex((s) => s.day_id === stop.day_id);
  const east = markerEastM(p.stops.length)[Math.max(0, i)];
  if (p.scene.kind === 'terrain') {
    return [p.x + east / 1000, (heightAt(p.scene.grid, east, 0) * exaggeration) / 1000 + STEM_KM, 0];
  }
  // Schematic: a row in front of the band, at the village level when the
  // itinerary gave one and at the band's foot otherwise.
  const base = p.scene.village_m ?? p.scene.lowest_m;
  return [p.x + east / 1000, (base * exaggeration) / 1000 + STEM_KM, 1];
}
