import Link from 'next/link';
import { listTrips } from '../src/web/jobs.js';
import { NewTripForm } from './new-trip-form.js';
import { STATUS_LABEL } from './status.js';

// Reads the state directory, which changes with every run.
export const dynamic = 'force-dynamic';

export default function HomePage() {
  const trips = listTrips();

  return (
    <>
      <h1>Plan a trip</h1>
      <p className="lede">
        Describe the trip in your own words: where, when, what you will be doing, where you are
        staying. You will be asked a few things the description cannot settle.
      </p>
      <NewTripForm />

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
