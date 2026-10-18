import { READ_ONLY, listTrips, readOnlyRefusal, startRun, tripIdFrom } from '../../../src/web/jobs.js';

export const dynamic = 'force-dynamic';

export async function GET(): Promise<Response> {
  return Response.json({ trips: listTrips() });
}

/** Start a run. Returns as soon as the job exists; the pipeline carries on behind it. */
export async function POST(request: Request): Promise<Response> {
  if (READ_ONLY) return readOnlyRefusal();
  const body = (await request.json().catch(() => null)) as { text?: unknown; name?: unknown } | null;
  const text = typeof body?.text === 'string' ? body.text : '';
  const name = typeof body?.name === 'string' ? body.name : '';

  const started = startRun(tripIdFrom(name, text), text);
  if (!started.ok) {
    return Response.json({ error: started.error }, { status: 400 });
  }
  return Response.json({ trip_id: started.tripId }, { status: 201 });
}
