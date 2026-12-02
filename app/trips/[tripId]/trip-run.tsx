'use client';

import { useCallback, useEffect, useState } from 'react';
import type { FormEvent, ReactNode } from 'react';
import type { TripView } from '../../../src/web/jobs.js';
import type { PendingQuestion, RunStage } from '../../../src/types.js';
import { STATUS_LABEL, acceptsAnswer, statusMessage } from '../../status.js';
import { TripNav } from './trip-nav.js';

const POLL_MS = 2000;

const STAGES: { stage: RunStage; label: string }[] = [
  { stage: 'L1', label: 'Read the trip into legs and days' },
  { stage: 'L2', label: 'Research each leg' },
  { stage: 'L3', label: 'Work out what each day needs' },
  { stage: 'L4', label: 'Match it against your wardrobe' },
  { stage: 'L5', label: 'Go through the plan with you' },
  { stage: 'L6', label: 'Re-plan from your answers' },
];

type StageMark = 'done' | 'running' | 'waiting' | 'queued' | 'stopped' | 'todo';

function markFor(index: number, trip: TripView): StageMark {
  if (trip.status === 'done') return 'done';
  const current = STAGES.findIndex((s) => s.stage === trip.run?.stage);
  if (index < current) return 'done';
  if (index > current) return 'todo';
  // A re-queued run keeps the stage it had reached, and that stage is not
  // stopped -- it is waiting for the slot. Saying "stopped here" about work
  // that is about to continue is the same small lie as the rest of this file.
  if (trip.status === 'queued') return 'queued';
  // Parked counts as waiting: the question is still open and the person can
  // still answer it. Only a run that will not continue is 'stopped'.
  if (trip.status === 'awaiting_answer' || trip.status === 'parked') return 'waiting';
  return trip.status === 'running' ? 'running' : 'stopped';
}

const MARK_TEXT: Record<StageMark, string> = {
  done: 'done',
  running: 'running',
  waiting: 'waiting for you',
  queued: 'waiting its turn',
  stopped: 'stopped here',
  todo: '',
};

/** Topics are `branch:subject`. A count per branch fits a table cell; the full list does not. */
function researchSummary(topics: string[]): string {
  if (topics.length === 0) return '-';
  const byBranch = new Map<string, number>();
  for (const topic of topics) {
    const branch = topic.split(':')[0]!;
    byBranch.set(branch, (byBranch.get(branch) ?? 0) + 1);
  }
  return [...byBranch].map(([branch, n]) => `${branch} ${n}`).join(', ');
}

/**
 * `panel` is the server-rendered "Ready to go?" answer. It reads trip state at
 * page load and is passed in rather than fetched here, so it is the same
 * object the export and get_readiness return. `timeline` is the same reading
 * of the same object, drawn across the dates.
 */
export function TripRun({ tripId, panel, timeline }: { tripId: string; panel?: ReactNode; timeline?: ReactNode }) {
  const [trip, setTrip] = useState<TripView | null>(null);
  const [problem, setProblem] = useState<string | null>(null);

  /** The view, `null` when there is no such trip, `undefined` when the server did not answer. */
  const load = useCallback(async (): Promise<TripView | null | undefined> => {
    try {
      const res = await fetch(`/api/trips/${tripId}`, { cache: 'no-store' });
      if (res.status === 404) {
        setProblem(`There is no trip called "${tripId}".`);
        return null;
      }
      const view = (await res.json()) as TripView;
      setTrip(view);
      setProblem(null);
      return view;
    } catch {
      // The run is on the server and unaffected. Keep what is on screen and
      // keep trying.
      setProblem('Cannot reach the server. Retrying.');
      return undefined;
    }
  }, [tripId]);

  // Everything on this page comes from trip state, so a poll is the whole
  // synchronisation story: a refresh mid-run starts again from the same place.
  useEffect(() => {
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const tick = async () => {
      const view = await load();
      if (stopped || view === null) return;
      // Queued and parked poll too: both move because of something happening
      // elsewhere -- the run ahead finishing, or the budget being raised.
      const active =
        !view ||
        view.status === 'running' ||
        view.status === 'awaiting_answer' ||
        view.status === 'queued' ||
        view.status === 'parked';
      if (active) timer = setTimeout(tick, POLL_MS);
    };
    void tick();
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [load]);

  if (!trip) return <p className={problem ? 'error' : 'hint'}>{problem ?? 'Loading...'}</p>;

  // Parked runs still show their question. That is the whole point of parking
  // rather than failing: the run gave up its turn, not its conversation.
  const pending = acceptsAnswer(trip) ? trip.run?.pending : null;
  const finished = trip.status === 'done' || trip.status === 'none';
  const message = statusMessage(trip);

  return (
    <>
      <p className="crumbs"><a href="/#trips">All trips</a> / {trip.trip_id}</p>
      <h1>{trip.name ?? trip.trip_id}</h1>
      <p className="trip-head">
        <span className={`status status-${trip.status}`}>{STATUS_LABEL[trip.status]}</span>
        {trip.name && <span className="hint">{trip.trip_id}</span>}
      </p>
      <TripNav tripId={tripId} current="plan" />
      {timeline}
      {panel}
      {problem && <p className="error">{problem}</p>}

      {/* One message per state, from one table. See app/status.ts for why
          these are not written inline any more. */}
      {message && (
        <p className={message.tone === 'error' ? 'error' : `notice notice-${trip.status}`}>
          {message.text}
          {trip.status === 'queued' && trip.queue_position !== null && (
            <> Position {trip.queue_position}.</>
          )}
          {message.operatorHint && <> {message.operatorHint}</>}
        </p>
      )}

      {/* The reason, under the message, and only where there is one to give.
          A failed run has an error; an abandoned one does not, because
          nothing went wrong. */}
      {trip.status === 'failed' && trip.run?.error && (
        <p className="hint">Reason: {trip.run.error}</p>
      )}

      {pending && <QuestionForm key={pending.question_id} tripId={tripId} question={pending} onPosted={load} />}

      {trip.run && (
        <section>
          <h2>Progress</h2>
          <ol className="stages">
            {STAGES.map((s, i) => {
              const mark = markFor(i, trip);
              return (
                <li key={s.stage} className={`stage stage-${mark}`}>
                  <span className="stage-id">{s.stage}</span>
                  <span>{s.label}</span>
                  <span className="stage-mark">{MARK_TEXT[mark]}</span>
                </li>
              );
            })}
          </ol>
        </section>
      )}

      <section>
        <h2>Written so far</h2>
        <ul className="written">
          {trip.written
            .filter((w) => w.count > 0)
            .map((w) => (
              <li key={w.label}>
                <strong>{w.count}</strong> {w.label}
              </li>
            ))}
        </ul>
        {trip.written.every((w) => w.count === 0) && <p className="hint">Nothing yet.</p>}

        {trip.legs.length > 0 && (
          <table>
            <thead>
              <tr>
                <th>Leg</th>
                <th>Where</th>
                <th>From</th>
                <th>Days</th>
                <th>Research</th>
              </tr>
            </thead>
            <tbody>
              {trip.legs.map((leg) => (
                <tr key={leg.leg_id} id={`leg-${leg.leg_id}`}>
                  <td>{leg.leg_id}</td>
                  <td>{leg.location}</td>
                  <td>{leg.start_date}</td>
                  <td>{leg.duration_days}</td>
                  <td title={leg.research.join('\n')}>{researchSummary(leg.research)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>

      {trip.questions.length > 0 && (
        <section>
          <h2>Questions so far</h2>
          <dl className="questions">
            {trip.questions.map((q) => (
              <div key={q.question_id}>
                <dt>{q.asked}</dt>
                <dd>{q.status === 'answered' ? q.answer : <em>{q.status}</em>}</dd>
              </div>
            ))}
          </dl>
        </section>
      )}

      {trip.run?.truncated && (
        <p className="truncated">{trip.run.truncated}</p>
      )}

      {trip.plan && (
        <section>
          <h2>{trip.run?.truncated ? 'The plan, cut short' : finished ? 'The plan' : 'The plan so far'}</h2>
          {trip.run?.truncated && <p className="error">{trip.run.truncated}</p>}
          {!finished && (
            <p className="hint">
              This is the plan the questions are about. It is recomputed if an answer changes it.
            </p>
          )}
          <pre className="plan">{trip.plan}</pre>
          {trip.run?.narrative && (
            <>
              <h3>Summary</h3>
              <div className="narrative">{trip.run.narrative}</div>
            </>
          )}
        </section>
      )}
    </>
  );
}

function QuestionForm({
  tripId,
  question,
  onPosted,
}: {
  tripId: string;
  question: PendingQuestion;
  onPosted: () => Promise<unknown>;
}) {
  const [answer, setAnswer] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function post(value: string | null) {
    setSending(true);
    setError(null);
    try {
      const res = await fetch(`/api/trips/${tripId}/answer`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ question_id: question.question_id, answer: value }),
      });
      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as { error?: string };
        setError(body.error ?? `The answer was not accepted (${res.status}).`);
      }
    } catch {
      setError('Could not reach the server. Your answer was not sent.');
    }
    // Either way, show what the server now says is pending.
    await onPosted();
    setSending(false);
  }

  function onSubmit(event: FormEvent) {
    event.preventDefault();
    if (answer.trim().length > 0) void post(answer);
  }

  // Lead with the finding, then the question, then what the answer changes.
  // Same order the terminal uses.
  return (
    <form className="question" onSubmit={onSubmit}>
      <p className="finding">{question.finding}</p>
      <p className="ask">{question.question}</p>
      {question.options && (
        <div className="options">
          {question.options.map((option) => (
            <button key={option} type="button" disabled={sending} onClick={() => void post(option)}>
              {option}
            </button>
          ))}
        </div>
      )}
      <label>
        {question.options ? 'Or in your own words' : 'Your answer'}
        <textarea value={answer} onChange={(e) => setAnswer(e.target.value)} rows={3} autoFocus />
      </label>
      <p className="hint">This changes: {question.what_it_changes}</p>
      {error && <p className="error">{error}</p>}
      <div className="row">
        <button type="submit" disabled={sending || answer.trim().length === 0}>
          Answer
        </button>
        {question.deferrable ? (
          <button type="button" className="quiet" disabled={sending} onClick={() => void post(null)}>
            Defer
          </button>
        ) : (
          <span className="hint">An answer is needed to continue.</span>
        )}
      </div>
    </form>
  );
}
