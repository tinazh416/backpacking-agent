import { READ_ONLY, postAnswer, readOnlyRefusal } from '../../../../../src/web/jobs.js';

export const dynamic = 'force-dynamic';

/** Answer the pending question. `answer: null` defers it. */
export async function POST(
  request: Request,
  context: { params: Promise<{ tripId: string }> },
): Promise<Response> {
  if (READ_ONLY) return readOnlyRefusal();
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
  return Response.json({ ok: true });
}
