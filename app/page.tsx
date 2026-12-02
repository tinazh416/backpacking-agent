import Link from 'next/link';
import { readinessFor, type Readiness } from '../src/data/readiness.js';
import { INVITE_MODE, MAX_DAYS, MAX_LEGS } from '../src/web/control.js';
import { openTripForPage } from '../src/web/data-pages.js';
import { listTrips } from '../src/web/jobs.js';
import { NewTripForm } from './new-trip-form.js';
import { STATUS_LABEL } from './status.js';
import { longDates } from './trips/[tripId]/timeline.js';

// Reads the state directory, which changes with every run.
export const dynamic = 'force-dynamic';

/**
 * What a card adds to the list entry: the trip's dates and its readiness.
 *
 * Both are read the way the trip page reads them -- the days on disk, and
 * readinessFor(). A trip with nothing on disk yet has neither, and one whose
 * readiness cannot be computed says so on its card rather than taking the
 * whole list down with it.
 */
async function cardDetail(tripId: string): Promise<{ dates: string | null; readiness: Readiness | null; problem: boolean }> {
  const found = openTripForPage(tripId);
  if (!found) return { dates: null, readiness: null, problem: false };
  const days = found.trip.days.map((d) => d.date).sort();
  const dates = days.length > 0 ? longDates(days[0]!, days.at(-1)!) : null;
  try {
    return { dates, readiness: await readinessFor(tripId, found.stateDir), problem: false };
  } catch {
    return { dates, readiness: null, problem: true };
  }
}

function ReadinessBadges({ r, problem }: { r: Readiness | null; problem: boolean }) {
  if (problem) return <span className="badge st-none">readiness unavailable</span>;
  if (!r || !r.has_plan) return <span className="badge st-none">no plan yet</span>;
  if (r.ready) return <span className="badge st-matched">ready</span>;
  return (
    <>
      {r.buy.length > 0 && <span className="badge st-gap">{r.buy.length} {r.buy.length === 1 ? 'gap' : 'gaps'}</span>}
      {r.short.length > 0 && <span className="badge st-short">{r.short.length} short</span>}
    </>
  );
}

export default async function HomePage() {
  const trips = listTrips();
  // One at a time: each opens the warehouse read-only and closes it again.
  const details = new Map<string, Awaited<ReturnType<typeof cardDetail>>>();
  for (const t of trips) details.set(t.trip_id, await cardDetail(t.trip_id));

  /**
   * A published plan bigger than the size limit, if there is one.
   *
   * The limit exists because research runs twice per leg and legs are what it
   * costs — not because longer trips do not work. Saying so with a link to one
   * that did is the difference between a demo constraint and an apparent bug,
   * and it is found rather than named so it stays true if the published set
   * changes.
   */
  const longer = trips
    .filter((t) => t.has_plan && t.legs > MAX_LEGS)
    .sort((a, b) => b.legs - a.legs)[0];

  return (
    <>
      {trips.length > 0 && (
        <section className="plain" id="trips">
          <h1>Your trips</h1>
          <p className="lede">Each one planned out of one bag: what every day needs, and what you still have to get.</p>
          <ul className="trip-cards">
            {trips.map((t) => {
              const d = details.get(t.trip_id)!;
              return (
                <li key={t.trip_id}>
                  <Link href={`/trips/${t.trip_id}`} className="trip-card">
                    <h3>{t.name ?? t.trip_id}</h3>
                    <p className="meta">
                      {d.dates ?? 'No dates yet'} · {t.legs} {t.legs === 1 ? 'leg' : 'legs'}
                    </p>
                    <span className="badges">
                      <ReadinessBadges r={d.readiness} problem={d.problem} />
                      {/* A trip never run from here with no plan: the readiness badge has already said so. */}
                      {(t.status !== 'none' || t.has_plan) && (
                        <span className={`status status-${t.status}`}>
                          {t.status === 'none' ? 'plan on file' : STATUS_LABEL[t.status]}
                        </span>
                      )}
                    </span>
                  </Link>
                </li>
              );
            })}
          </ul>
        </section>
      )}

      <div id="new">
        {trips.length > 0 ? <h2>Plan a trip</h2> : <h1>Plan a trip</h1>}
        <p className="lede">
          Describe the trip in your own words: where, when, what you will be doing, where you are
          staying. You will be asked a few things the description cannot settle.
        </p>
        <NewTripForm
          inviteMode={INVITE_MODE}
          maxLegs={MAX_LEGS}
          maxDays={MAX_DAYS}
          longerExample={
            longer ? { tripId: longer.trip_id, name: longer.name, legs: longer.legs } : null
          }
        />
      </div>
    </>
  );
}
