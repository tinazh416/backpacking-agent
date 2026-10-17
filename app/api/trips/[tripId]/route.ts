import { readTrip } from '../../../../src/web/jobs.js';

export const dynamic = 'force-dynamic';

/** What the page polls: trip state, shaped for display. */
export async function GET(
  _request: Request,
  context: { params: Promise<{ tripId: string }> },
): Promise<Response> {
  const { tripId } = await context.params;
  const trip = readTrip(tripId);
  if (!trip) {
    return Response.json({ error: `No trip called "${tripId}".` }, { status: 404 });
  }
  return Response.json(trip);
}
