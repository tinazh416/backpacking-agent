/**
 * Download the terrain tiles around each matched resort of a trip.
 *
 *   npm run terrain:fetch <tripId>
 *
 * AWS Terrain Tiles, Terrarium PNG, zoom 12, a 10 km x 10 km box around each
 * resort's coordinates in dim_resort. Public bucket, no key. Tiles already on
 * disk are not downloaded again. Writes:
 *   data/raw/terrain/terrarium/12/<x>/<y>.png   raw tiles (gitignored with data/raw)
 *   data/raw/terrain/manifest.json              url, sha256, bytes, download date per tile
 *   data/cards/aws-terrain-tiles.md             the dataset card
 * A tile that fails to download is reported and left missing: that resort's
 * scene falls back to the schematic, and says so. Nothing is filled in.
 */

import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { defaultContext } from '../src/mcp/context.js';
import { getSnowExposure } from '../src/mcp/tools-data.js';
import { openTrip, skiLegs } from '../src/data/trips.js';
import { TERRAIN_DIR, TILE_URL, ZOOM, tilePath, tilesFor } from '../src/data/terrain/tiles.js';
import { renderTerrainCard, type TileRecord } from '../src/data/terrain/card.js';

const MANIFEST = join(TERRAIN_DIR, 'manifest.json');

async function main(): Promise<void> {
  const tripId = process.argv[2];
  if (!tripId) throw new Error('usage: npm run terrain:fetch <tripId>');
  const ctx = defaultContext();
  const manifest: Record<string, TileRecord> = existsSync(MANIFEST) ? JSON.parse(readFileSync(MANIFEST, 'utf8')) : {};
  const resorts: { leg_id: string; resort_id: number; name: string; tiles: string[]; failed: string[] }[] = [];

  for (const leg of skiLegs(openTrip(tripId, ctx.stateDir))) {
    const exp = await getSnowExposure(ctx, { tripId, legId: leg.leg_id });
    const r = exp.resort;
    if (!r || r.latitude === undefined || r.longitude === undefined) {
      console.log(`${leg.leg_id}: no matched resort, nothing to download`);
      continue;
    }
    const entry = { leg_id: leg.leg_id, resort_id: r.resort_id, name: r.resort_name, tiles: [] as string[], failed: [] as string[] };
    for (const t of tilesFor(r.latitude, r.longitude, 5000, ZOOM)) {
      const id = `${t.z}/${t.x}/${t.y}`;
      entry.tiles.push(id);
      const path = tilePath(t.z, t.x, t.y);
      if (existsSync(path) && manifest[id]) continue;
      const url = TILE_URL(t.z, t.x, t.y);
      try {
        const res = await fetch(url);
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const bytes = Buffer.from(await res.arrayBuffer());
        mkdirSync(dirname(path), { recursive: true });
        writeFileSync(path, bytes);
        manifest[id] = { tile: id, url, sha256: createHash('sha256').update(bytes).digest('hex'), bytes: bytes.length, downloaded_at: new Date().toISOString() };
        console.log(`  ${id}  ${bytes.length} bytes`);
      } catch (err) {
        entry.failed.push(`${id}: ${err instanceof Error ? err.message : String(err)}`);
        console.error(`  FAILED ${id}: ${err instanceof Error ? err.message : String(err)}`);
      }
    }
    resorts.push(entry);
    console.log(`${leg.leg_id} ${r.resort_name}: ${entry.tiles.length} tiles${entry.failed.length ? `, ${entry.failed.length} FAILED` : ''}`);
  }

  mkdirSync(TERRAIN_DIR, { recursive: true });
  writeFileSync(MANIFEST, JSON.stringify(manifest, null, 2));
  mkdirSync('data/cards', { recursive: true });
  writeFileSync('data/cards/aws-terrain-tiles.md', renderTerrainCard(Object.values(manifest), resorts));
  console.log(`wrote ${MANIFEST} and data/cards/aws-terrain-tiles.md`);
}

main().catch((err: unknown) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
});
