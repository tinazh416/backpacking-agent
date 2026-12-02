/**
 * The three views of one trip, as tabs. No hooks: used by the server-rendered
 * coverage and conditions pages and by the client-rendered trip page alike.
 */

const TABS = [
  { key: 'plan', path: '', label: 'Plan' },
  { key: 'coverage', path: '/coverage', label: 'Coverage by day' },
  { key: 'conditions', path: '/conditions', label: 'Snow conditions' },
] as const;

export function TripNav({ tripId, current }: { tripId: string; current: (typeof TABS)[number]['key'] }) {
  return (
    <nav className="trip-nav" aria-label="Trip pages">
      {TABS.map((t) => (
        <a key={t.key} href={`/trips/${tripId}${t.path}`} aria-current={t.key === current ? 'page' : undefined}>
          {t.label}
        </a>
      ))}
    </nav>
  );
}
