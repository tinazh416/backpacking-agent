/**
 * The readiness checklist, for download or for a script.
 *
 *   ?format=md    Markdown with checkboxes
 *   ?format=csv   one row per item to get or top up
 *   ?format=json  the whole Readiness object (the default)
 *
 * All three come from readinessFor(), the function behind the trip page's
 * panel and the MCP get_readiness tool. Read-only.
 */

import { openTripForPage } from '../../../../../src/web/data-pages.js';
import { readinessFor } from '../../../../../src/data/readiness.js';
import { readinessCsv, readinessMarkdown } from '../../../../../src/data/readiness-export.js';

export async function GET(req: Request, { params }: { params: Promise<{ tripId: string }> }) {
  const { tripId } = await params;
  const found = openTripForPage(tripId);
  if (!found) return new Response('No such trip.', { status: 404 });
  const r = await readinessFor(tripId, found.stateDir);
  const format = new URL(req.url).searchParams.get('format') ?? 'json';
  if (format === 'md') {
    return new Response(readinessMarkdown(r), {
      headers: { 'content-type': 'text/markdown; charset=utf-8', 'content-disposition': `attachment; filename="${tripId}-checklist.md"` },
    });
  }
  if (format === 'csv') {
    return new Response(readinessCsv(r), {
      headers: { 'content-type': 'text/csv; charset=utf-8', 'content-disposition': `attachment; filename="${tripId}-checklist.csv"` },
    });
  }
  if (format !== 'json') return new Response('format must be md, csv or json.', { status: 400 });
  return Response.json(r);
}
