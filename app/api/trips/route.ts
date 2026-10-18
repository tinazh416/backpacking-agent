import { REQUIRED_ELICITATIONS } from '../../../src/elicitations.js';
import type { Elicited } from '../../../src/web/jobs.js';
import { READ_ONLY, listTrips, readOnlyRefusal, startRun, tripIdFrom } from '../../../src/web/jobs.js';

export const dynamic = 'force-dynamic';

export async function GET(): Promise<Response> {
  return Response.json({ trips: listTrips() });
}

/**
 * The three answers L1 needs, off the form. Only the known ids are read, so a
 * client cannot file a QUESTION record of its own choosing through here.
 */
function elicitedFrom(body: Record<string, unknown> | null): Elicited {
  const sent = (body?.elicited ?? {}) as Record<string, unknown>;
  const elicited: Elicited = {};
  for (const r of REQUIRED_ELICITATIONS) {
    if (typeof sent[r.id] === 'string') elicited[r.id] = sent[r.id] as string;
  }
  return elicited;
}

/** Start a run. Returns as soon as the job exists; the pipeline carries on behind it. */
export async function POST(request: Request): Promise<Response> {
  if (READ_ONLY) return readOnlyRefusal();
  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  const text = typeof body?.text === 'string' ? body.text : '';
  const name = typeof body?.name === 'string' ? body.name : '';

  const started = startRun(tripIdFrom(name, text), text, { elicited: elicitedFrom(body) });
  if (!started.ok) {
    return Response.json({ error: started.error }, { status: 400 });
  }
  return Response.json({ trip_id: started.tripId }, { status: 201 });
}
