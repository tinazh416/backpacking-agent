import { REQUIRED_ELICITATIONS } from '../../../src/elicitations.js';
import { boot } from '../../../src/web/boot.js';
import { INVITE_MODE } from '../../../src/web/control.js';
import type { Elicited } from '../../../src/web/jobs.js';
import { READ_ONLY, listTrips, readOnlyRefusal, startRun, tripIdFrom } from '../../../src/web/jobs.js';
import { submit } from '../../../src/web/runner.js';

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
  try {
    boot();
  } catch (err) {
    // A second instance, almost always. Refusing to serve is the point: the
    // run slot and the ledger are state in one process.
    return Response.json({ error: err instanceof Error ? err.message : String(err) }, { status: 503 });
  }

  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  const text = typeof body?.text === 'string' ? body.text : '';
  const name = typeof body?.name === 'string' ? body.name : '';
  const code = typeof body?.code === 'string' ? body.code : '';
  const elicited = elicitedFrom(body);

  if (text.trim().length === 0) {
    return Response.json({ error: 'The trip description is empty.' }, { status: 400 });
  }
  const missing = REQUIRED_ELICITATIONS.filter((r) => (elicited[r.id] ?? '').trim().length === 0);
  if (missing.length > 0) {
    return Response.json(
      {
        error: `Three things have to be answered before a run starts: ${missing.map((r) => r.question).join(' ')}`,
      },
      { status: 400 },
    );
  }

  // Two deployments, one route. With no control directory there is no code, no
  // queue and no cap, and a run starts the moment it is asked for -- which is
  // the single-user case and how this has always worked. With one, nothing
  // starts without a code and a place in the queue.
  if (!INVITE_MODE) {
    const started = startRun(tripIdFrom(name, text), text, { elicited });
    if (!started.ok) return Response.json({ error: started.error }, { status: 400 });
    return Response.json({ trip_id: started.tripId }, { status: 201 });
  }

  if (code.trim().length === 0) {
    return Response.json({ error: 'An invite code is needed to start a run.' }, { status: 403 });
  }
  const queued = submit({ code, tripId: tripIdFrom(name, text), tripText: text, elicited });
  if (!queued.ok) return Response.json({ error: queued.error }, { status: queued.status });
  return Response.json({ trip_id: queued.tripId, position: queued.position }, { status: 201 });
}
