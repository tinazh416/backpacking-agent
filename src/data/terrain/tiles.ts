/**
 * Real terrain around a resort, from AWS Terrain Tiles (Terrarium PNG, Web
 * Mercator). Pure functions plus reading tiles that are already on disk; the
 * download is scripts/terrain-fetch.ts, a separate and explicit act.
 *
 * One transformation happens to the heights, and it is named: the grid is
 * resampled bilinearly from tile pixels (about 27 m at zoom 12 in the Alps)
 * onto a regular grid in ground metres around the resort. Nothing is smoothed,
 * filled or invented; a missing tile means no terrain, not a flat one.
 */

import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { PNG } from 'pngjs';

export const ZOOM = 12;
export const TILE_URL = (z: number, x: number, y: number) =>
  `https://s3.amazonaws.com/elevation-tiles-prod/terrarium/${z}/${x}/${y}.png`;
export const TERRAIN_DIR = 'data/raw/terrain';
export const tilePath = (z: number, x: number, y: number, dir = TERRAIN_DIR) => join(dir, 'terrarium', `${z}`, `${x}`, `${y}.png`);

const R = 6378137;

/** Fractional global pixel coordinates of a point at a zoom (256 px tiles). */
export function globalPixel(lat: number, lon: number, z = ZOOM): { px: number; py: number } {
  const n = 256 * 2 ** z;
  const s = Math.sin((lat * Math.PI) / 180);
  return {
    px: ((lon + 180) / 360) * n,
    py: (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * n,
  };
}

/** Ground metres to Web Mercator metres at a latitude. */
const mercScale = (lat: number) => 1 / Math.cos((lat * Math.PI) / 180);

/** Pixels per ground metre at a latitude and zoom. */
export function pixelsPerMetre(lat: number, z = ZOOM): number {
  return ((256 * 2 ** z) / (2 * Math.PI * R)) * mercScale(lat);
}

/** Every tile a box of `halfM` ground metres around a point touches. */
export function tilesFor(lat: number, lon: number, halfM: number, z = ZOOM): { z: number; x: number; y: number }[] {
  const { px, py } = globalPixel(lat, lon, z);
  const d = halfM * pixelsPerMetre(lat, z);
  const out = [];
  for (let x = Math.floor((px - d) / 256); x <= Math.floor((px + d) / 256); x++) {
    for (let y = Math.floor((py - d) / 256); y <= Math.floor((py + d) / 256); y++) out.push({ z, x, y });
  }
  return out;
}

/** Terrarium: metres = R * 256 + G + B / 256 - 32768. */
export const terrarium = (r: number, g: number, b: number) => r * 256 + g + b / 256 - 32768;

export interface DecodedTile { width: number; height: number; heights: Float64Array }

export function decodeTile(png: Buffer): DecodedTile {
  const img = PNG.sync.read(png);
  const heights = new Float64Array(img.width * img.height);
  for (let i = 0; i < heights.length; i++) {
    heights[i] = terrarium(img.data[i * 4], img.data[i * 4 + 1], img.data[i * 4 + 2]);
  }
  return { width: img.width, height: img.height, heights };
}

export interface TerrainGrid {
  center: { lat: number; lon: number };
  /** Ground metres from the centre to each edge. */
  half_m: number;
  /** Samples per side; row 0 is the south edge, column 0 the west edge. */
  n: number;
  cell_m: number;
  heights: number[];
  min_m: number;
  max_m: number;
  /** Height at the centre point, i.e. at the resort's coordinates. */
  center_m: number;
  tiles: { z: number; x: number; y: number }[];
}

/** The grid, or the list of tiles that are not on disk. */
export function buildGrid(
  lat: number, lon: number, halfM = 5000, n = 161, dir = TERRAIN_DIR, z = ZOOM,
): { grid: TerrainGrid } | { missing: string[] } {
  const tiles = tilesFor(lat, lon, halfM, z);
  const missing = tiles.filter((t) => !existsSync(tilePath(t.z, t.x, t.y, dir))).map((t) => `${t.z}/${t.x}/${t.y}`);
  if (missing.length) return { missing };
  const decoded = new Map(tiles.map((t) => [`${t.x}/${t.y}`, decodeTile(readFileSync(tilePath(t.z, t.x, t.y, dir)))]));

  const at = (gx: number, gy: number): number => {
    const tx = Math.floor(gx / 256), ty = Math.floor(gy / 256);
    const t = decoded.get(`${tx}/${ty}`);
    if (!t) throw new Error(`pixel ${gx},${gy} falls outside the downloaded tiles`);
    return t.heights[(gy - ty * 256) * t.width + (gx - tx * 256)];
  };
  const sample = (px: number, py: number): number => {
    const x0 = Math.floor(px - 0.5), y0 = Math.floor(py - 0.5);
    const fx = px - 0.5 - x0, fy = py - 0.5 - y0;
    return (at(x0, y0) * (1 - fx) + at(x0 + 1, y0) * fx) * (1 - fy) + (at(x0, y0 + 1) * (1 - fx) + at(x0 + 1, y0 + 1) * fx) * fy;
  };

  const { px: cx, py: cy } = globalPixel(lat, lon, z);
  const ppm = pixelsPerMetre(lat, z);
  const cell = (2 * halfM) / (n - 1);
  const heights: number[] = [];
  for (let row = 0; row < n; row++) {
    const north = -halfM + row * cell; // row 0 = south
    for (let col = 0; col < n; col++) {
      const east = -halfM + col * cell;
      heights.push(Math.round(sample(cx + east * ppm, cy - north * ppm) * 10) / 10);
    }
  }
  return {
    grid: {
      center: { lat, lon }, half_m: halfM, n, cell_m: cell, heights,
      min_m: Math.min(...heights), max_m: Math.max(...heights),
      center_m: Math.round(sample(cx, cy)), tiles,
    },
  };
}

/**
 * Contour at one elevation by marching squares. Segments are in ground metres
 * from the centre, east and north. Empty when the terrain never reaches the level.
 */
export function contour(g: TerrainGrid, level: number): [number, number, number, number][] {
  const segs: [number, number, number, number][] = [];
  const h = (r: number, c: number) => g.heights[r * g.n + c];
  const xy = (r: number, c: number): [number, number] => [-g.half_m + c * g.cell_m, -g.half_m + r * g.cell_m];
  const lerp = (a: [number, number], b: [number, number], ha: number, hb: number): [number, number] => {
    const t = (level - ha) / (hb - ha);
    return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
  };
  for (let r = 0; r < g.n - 1; r++) {
    for (let c = 0; c < g.n - 1; c++) {
      const corners: [number, number][] = [xy(r, c), xy(r, c + 1), xy(r + 1, c + 1), xy(r + 1, c)];
      const hs = [h(r, c), h(r, c + 1), h(r + 1, c + 1), h(r + 1, c)];
      const pts: [number, number][] = [];
      for (let i = 0; i < 4; i++) {
        const j = (i + 1) % 4;
        if ((hs[i] < level) !== (hs[j] < level)) pts.push(lerp(corners[i], corners[j], hs[i], hs[j]));
      }
      if (pts.length >= 2) segs.push([pts[0][0], pts[0][1], pts[1][0], pts[1][1]]);
      if (pts.length === 4) segs.push([pts[2][0], pts[2][1], pts[3][0], pts[3][1]]);
    }
  }
  return segs.map((s) => s.map((v) => Math.round(v)) as [number, number, number, number]);
}
