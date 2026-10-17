import { TripRun } from './trip-run.js';

export default async function TripPage({ params }: { params: Promise<{ tripId: string }> }) {
  const { tripId } = await params;
  return <TripRun tripId={tripId} />;
}
