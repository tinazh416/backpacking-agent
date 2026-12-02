import { notFound } from 'next/navigation';
import { computeCoverage, groupMissing, missingSentence, summarizeCoverage, type Coverage, type MissingItem } from '../../../../src/data/coverage.js';
import { readinessFor } from '../../../../src/data/readiness.js';
import { openTripForPage } from '../../../../src/web/data-pages.js';
import { TripTimeline, timelineLegs } from '../timeline.js';
import { TripNav } from '../trip-nav.js';
import { CoverageGrid } from './coverage-grid.js';

export const dynamic = 'force-dynamic';

/**
 * What each day needs and what answers it. The grid and the summary both come
 * from computeCoverage() -- the function the MCP get_coverage tool calls -- so
 * the page, its summary and the tool cannot disagree.
 */
export default async function CoveragePage({
  params,
  searchParams,
}: {
  params: Promise<{ tripId: string }>;
  searchParams: Promise<{ leg?: string | string[] }>;
}) {
  const { tripId } = await params;
  const { leg } = await searchParams;
  const found = openTripForPage(tripId);
  if (!found) notFound();
  const coverage = computeCoverage(found.trip);
  const missing = summarizeCoverage(coverage);
  // ?leg= narrows the grid to one leg's days. A view of the same cells, held
  // in the URL so it survives a refresh; an id that is not a leg of this trip
  // is ignored rather than drawn as an empty grid.
  const focus = coverage.legs.find((l) => l.leg_id === leg) ?? null;
  const base = `/trips/${tripId}/coverage`;
  const legs = timelineLegs(coverage.legs, await readinessFor(tripId, found.stateDir));

  return (
    <div className="wide">
      <p className="crumbs"><a href="/#trips">All trips</a> / <a href={`/trips/${tripId}`}>{tripId}</a> / coverage</p>
      <h1>What each day needs, and what answers it</h1>
      <TripNav tripId={tripId} current="coverage" />
      <TripTimeline
        legs={legs}
        hrefFor={(legId) => `${base}?leg=${encodeURIComponent(legId)}#grid`}
        current={focus?.leg_id}
        hint={focus ? `The grid below shows ${focus.label} only.` : 'Click a leg to narrow the grid below to its days.'}
        action={focus ? <a href={`${base}#grid`}>Show all legs</a> : undefined}
      />
      {coverage.missing.map((m) => <p key={m} className="notice">{m}</p>)}
      {coverage.anomalies.map((m) => <p key={m} className="error">{m}</p>)}
      <MissingSummary items={missing} coverage={coverage} />
      <CoverageGrid coverage={coverage} missingSlots={missing.map((m) => m.slot)} focusLeg={focus?.leg_id ?? null} />
    </div>
  );
}

const ADVICE: Record<string, string> = {
  buy_before: 'buy before you leave',
  buy_en_route: 'buy on the way',
  rent: 'rent it there',
  substitute: 'substitute something you have',
  accept_risk: 'go without it (accept the risk)',
};

function advice(m: MissingItem, coverage: Coverage): string {
  if (!m.recommendation) return 'not in the gap list, so no advice on sourcing it';
  const where = m.sourcing_window ? coverage.legs.find((l) => l.leg_id === m.sourcing_window)?.label : null;
  return `${ADVICE[m.recommendation] ?? m.recommendation}${where ? ` (best in ${where})` : ''}`;
}

function MissingLine({ m, coverage }: { m: MissingItem; coverage: Coverage }) {
  return (
    <li>
      <a href={`#row-${m.slot}`}><strong>{m.display}</strong></a>
      {m.kind === 'short' && m.shortfall !== null && m.required !== null && <> &middot; {m.shortfall} short of {m.required}</>}
      {' '}&middot; {m.days} {m.days === 1 ? 'day' : 'days'}: {m.legs.map((l) => `${l.label} ${l.days}`).join(', ')}
      {' '}&middot; <span className="hint">{advice(m, coverage)}</span>
    </li>
  );
}

function MissingSummary({ items, coverage }: { items: MissingItem[]; coverage: Coverage }) {
  if (coverage.missing.length) return null;
  const gaps = items.filter((m) => m.kind === 'gap');
  const short = items.filter((m) => m.kind === 'short');
  if (items.length === 0) {
    return <section className="cov-summary"><h2>Nothing is missing</h2><p>Every need on every day is answered by something owned or provided on site.</p></section>;
  }
  const groups = groupMissing(items, coverage);
  return (
    <section className="cov-summary">
      <h2>What this trip is missing</h2>
      {groups.map((g) => <p key={g.legs.map((l) => l.leg_id).join('|')} className="cov-headline">{missingSentence(g)}</p>)}
      {short.length > 0 && (
        <p className="cov-headline">
          Too few for the trip: {short.map((m) => `${m.display} (${m.shortfall ?? '?'} short of ${m.required ?? '?'})`).join(', ')}.
        </p>
      )}
      <p className="hint">Day counts are the days the need falls on. Details per item, with sourcing advice:</p>
      {gaps.length > 0 && (
        <>
          <h3><span className="dot st-gap" aria-hidden="true" />Nothing you own covers these ({gaps.length})</h3>
          <ul>{gaps.map((m) => <MissingLine key={m.slot} m={m} coverage={coverage} />)}</ul>
        </>
      )}
      {short.length > 0 && (
        <>
          <h3><span className="dot st-short" aria-hidden="true" />You own some, but not enough for the trip ({short.length})</h3>
          <ul>{short.map((m) => <MissingLine key={m.slot} m={m} coverage={coverage} />)}</ul>
        </>
      )}
      <p className="hint">Days are split by leg. Click a name to find its row below.</p>
    </section>
  );
}
