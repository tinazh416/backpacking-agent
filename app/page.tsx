import Link from 'next/link';
import { INVITE_MODE, MAX_DAYS, MAX_LEGS } from '../src/web/control.js';
import { listTrips } from '../src/web/jobs.js';
import { NewTripForm } from './new-trip-form.js';
import { STATUS_LABEL } from './status.js';

// Reads the state directory, which changes with every run.
export const dynamic = 'force-dynamic';

export default function HomePage() {
  const trips = listTrips();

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
      <h1>Plan a trip</h1>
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

      {trips.length > 0 && (
        <section>
          <h2>Trips</h2>
          <ul className="trips">
            {trips.map((t) => (
              <li key={t.trip_id}>
                <Link href={`/trips/${t.trip_id}`}>{t.name ?? t.trip_id}</Link>
                <span className={`status status-${t.status}`}>
                  {t.status === 'none' ? (t.has_plan ? 'plan on file' : 'no plan yet') : STATUS_LABEL[t.status]}
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}
    </>
  );
}
