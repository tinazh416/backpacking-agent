import { openTripForPage } from '../../../src/web/data-pages.js';
import { readinessFor } from '../../../src/data/readiness.js';
import { ReadinessPanel } from './readiness-panel.js';
import { TripRun } from './trip-run.js';

export const dynamic = 'force-dynamic';

export default async function TripPage({ params }: { params: Promise<{ tripId: string }> }) {
  const { tripId } = await params;
  // The panel reads trip state as it is on disk when the page loads. A trip
  // that has no state yet (a run just queued) gets no panel, not an empty one.
  const found = openTripForPage(tripId);
  const panel = found ? <ReadinessPanel r={await readinessFor(tripId, found.stateDir)} /> : null;
  return <TripRun tripId={tripId} panel={panel} />;
}
