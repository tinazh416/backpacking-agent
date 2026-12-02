/**
 * The input to the Blender scene: get_snow_exposure's output for every ski leg
 * of a trip, and nothing else.
 *
 *   npm run export:3d <tripId>   ->  data/warehouse/3d/<tripId>.json
 *
 * Gitignored with the rest of the warehouse: it can carry values from the
 * unknown-license source.
 */

import { mkdirSync, writeFileSync } from 'node:fs';
import { defaultContext } from '../src/mcp/context.js';
import { buildScene } from '../src/data/snow/scene.js';

const OUT_DIR = 'data/warehouse/3d';

async function main(): Promise<void> {
  const tripId = process.argv[2];
  if (!tripId) throw new Error('usage: npm run export:3d <tripId>');
  const scene = await buildScene(defaultContext(), tripId);
  mkdirSync(OUT_DIR, { recursive: true });
  const file = `${OUT_DIR}/${tripId}.json`;
  writeFileSync(file, JSON.stringify(scene, null, 2));
  console.log(`wrote ${file}: ${scene.legs.length} ski legs, ${scene.legs.filter((l) => l.resort).length} with a resort`);
}

main().catch((err: unknown) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
});
