import { boot } from '../../../../../src/web/boot.js';
import { INVITE_MODE } from '../../../../../src/web/control.js';
import { READ_ONLY, postAnswer, readOnlyRefusal } from '../../../../../src/web/jobs.js';
import { resumeAfterAnswer } from '../../../../../src/web/runner.js';

export const dynamic = 'force-dynamic';

/** Answer the pending question. `answer: null` defers it. */
export async function POST(
  request: Request,
  context: { params: Promise<{ tripId: string }> },
): Promise<Response> {
  if (READ_ONLY) return readOnlyRefusal();
  try {
    boot();
  } catch (err) {
    return Response.json({ error: err instanceof Error ? err.message : String(err) }, { status: 503 });
  }

  const { tripId } = await context.params;
  const body = (await request.json().catch(() => null)) as
    | { question_id?: unknown; answer?: unknown }
    | null;

  if (typeof body?.question_id !== 'string') {
    return Response.json({ error: 'question_id is missing.' }, { status: 400 });
  }
  if (body.answer !== null && typeof body.answer !== 'string') {
    return Response.json({ error: 'answer must be text, or null to defer.' }, { status: 400 });
  }

  const posted = postAnswer(tripId, body.question_id, body.answer);
  if (!posted.ok) {
    return Response.json({ error: posted.error }, { status: 409 });
  }

  // The answer is on disk either way. This only decides whether a run that
  // gave up its turn may take another one, which is a budget question.
  if (INVITE_MODE) {
    const resumed = resumeAfterAnswer(tripId);
    if (!resumed.ok) {
      // Accepted, not started. 202 rather than an error: the answer was
      // recorded, and that is what the visitor was asked for.
      return Response.json({ ok: true, queued: false, note: resumed.error }, { status: 202 });
    }
  }
  return Response.json({ ok: true });
}
