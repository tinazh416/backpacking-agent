import { computeCoverage } from '../../../src/data/coverage.js';
import { openTripForPage } from '../../../src/web/data-pages.js';
import { readinessFor } from '../../../src/data/readiness.js';
import { ReadinessPanel } from './readiness-panel.js';
import { TripTimeline, timelineLegs } from './timeline.js';
import { TripRun } from './trip-run.js';

export const dynamic = 'force-dynamic';

export default async function TripPage({ params }: { params: Promise<{ tripId: string }> }) {
  const { tripId } = await params;
  // The panel and the timeline read trip state as it is on disk when the page
  // loads. A trip that has no state yet (a run just queued) gets neither, not
  // empty ones.
  const found = openTripForPage(tripId);
  if (!found) return <TripRun tripId={tripId} />;
  const r = await readinessFor(tripId, found.stateDir);
  const legs = timelineLegs(computeCoverage(found.trip).legs, r);
  const timeline = (
    <TripTimeline
      legs={legs}
      hrefFor={(legId) => `#leg-${legId}`}
      hint="Coloured by what each leg is still missing. Click a leg to find it in the list below."
    />
  );
  return <TripRun tripId={tripId} timeline={timeline} panel={<ReadinessPanel r={r} />} />;
}
