/**
 * The 3D snow scene and what it was drawn from, for the conditions page.
 *
 *   scene.png       the headless Blender render (npm run render:3d)
 *   scene.json      the get_snow_exposure output it was drawn from
 *   findings.json   the snow findings on file in the trip's research
 *
 * Read-only, and only these three names: the warehouse folder is not public,
 * and a file parameter that reached it freely would make it so.
 */

import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { openTripForPage } from '../../../../../../src/web/data-pages.js';
import { legResearch } from '../../../../../../src/data/trips.js';
import { SNOW_TOPIC, SNOW_WRITER } from '../../../../../../src/data/snow/findings.js';

const DIR = 'data/warehouse/3d';

export async function GET(_req: Request, { params }: { params: Promise<{ tripId: string; file: string }> }) {
  const { tripId, file } = await params;
  const found = openTripForPage(tripId);
  if (!found) return new Response('No such trip.', { status: 404 });

  if (file === 'findings.json') {
    const findings = found.trip.legs.flatMap((l) =>
      legResearch(found.trip, l.leg_id, SNOW_TOPIC).filter((r) => r.written_by === SNOW_WRITER));
    return Response.json({ trip_id: tripId, written_by: SNOW_WRITER, records: findings });
  }

  const ext = file === 'scene.png' ? 'png' : file === 'scene.json' ? 'json' : null;
  if (!ext) return new Response('Only scene.png, scene.json and findings.json are served here.', { status: 404 });
  const path = join(DIR, `${tripId}.${ext}`);
  if (!existsSync(path)) {
    return new Response(`Not rendered yet. Run: npm run render:3d ${tripId}`, { status: 404 });
  }
  return new Response(readFileSync(path), {
    headers: { 'content-type': ext === 'png' ? 'image/png' : 'application/json', 'cache-control': 'no-store' },
  });
}
