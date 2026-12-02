/**
 * The 3D explorer's data, for the conditions page: one stop per trip day with
 * its needs, and per ski leg the height grid, snow lines and contours.
 *
 * Read from disk on every request -- trip state, the warehouse, and the
 * terrain tiles under data/raw/terrain -- and read-only. It downloads nothing:
 * a leg whose tiles are not on disk comes back as a schematic with the reason.
 */

import { openTripForPage } from '../../../../../src/web/data-pages.js';
import { buildExplorer } from '../../../../../src/data/explorer.js';
import { WAREHOUSE_FILE } from '../../../../../src/data/warehouse.js';

export const dynamic = 'force-dynamic';

export async function GET(_req: Request, { params }: { params: Promise<{ tripId: string }> }) {
  const { tripId } = await params;
  const found = openTripForPage(tripId);
  if (!found) return new Response('No such trip.', { status: 404 });
  const explorer = await buildExplorer({ stateDir: found.stateDir, warehouseFile: WAREHOUSE_FILE, sqlDir: 'sql' }, tripId);
  return Response.json(explorer, { headers: { 'cache-control': 'no-store' } });
}
