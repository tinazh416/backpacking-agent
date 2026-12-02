import { existsSync, readFileSync } from 'node:fs';
import { notFound } from 'next/navigation';
import { computeCoverage } from '../../../../src/data/coverage.js';
import { readinessFor } from '../../../../src/data/readiness.js';
import { openTripForPage } from '../../../../src/web/data-pages.js';
import { TripTimeline, timelineLegs } from '../timeline.js';
import { TripNav } from '../trip-nav.js';
import { conditionsView, type LegConditionsView } from '../../../../src/data/conditions-view.js';
import { WAREHOUSE_FILE, openWarehouse } from '../../../../src/data/warehouse.js';
import { REFERENT_LABEL } from '../../../../src/data/reconcile/claims.js';
import { SnowCoverChart, SnowfallChart } from './charts.js';
import { TripExplorer } from './explorer.js';

export const dynamic = 'force-dynamic';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export default async function ConditionsPage({ params }: { params: Promise<{ tripId: string }> }) {
  const { tripId } = await params;
  const found = openTripForPage(tripId);
  if (!found) notFound();

  let legs: LegConditionsView[] | null = null;
  if (existsSync(WAREHOUSE_FILE)) {
    const wh = await openWarehouse(WAREHOUSE_FILE, true);
    try {
      legs = await conditionsView(wh.conn, tripId, found.stateDir);
    } finally {
      wh.close();
    }
  }

  // The same timeline as the other trip pages. A leg links to its section
  // here only if it has one: this page draws the ski legs and no others.
  const timeline = timelineLegs(computeCoverage(found.trip).legs, await readinessFor(tripId, found.stateDir));
  const drawn = new Set(legs?.map((l) => l.leg_id));

  return (
    <div className="wide">
      <p className="crumbs"><a href="/#trips">All trips</a> / <a href={`/trips/${tripId}`}>{tripId}</a> / conditions</p>
      <h1>Snow conditions for the ski legs</h1>
      <TripNav tripId={tripId} current="conditions" />
      <TripTimeline
        legs={timeline}
        hrefFor={(legId) => (drawn.has(legId) ? `#leg-${legId}` : null)}
        hint="Coloured by what each leg is still missing. Click a ski leg to jump to its conditions."
        inertReason={legs === null ? 'Nothing on this page for it: the warehouse is not built' : 'Nothing on this page for it: no lift-served ski day'}
      />
      <p className="hint">
        From the warehouse (gold tables) beside the leg&apos;s own research. Missing data is drawn as a gap and never
        filled in; quarantined values are drawn as &times; at what the file said. Hover for values and sources.
      </p>
      <TripExplorer tripId={tripId} />
      <SnowScene tripId={tripId} />
      {legs === null && <p className="notice">The warehouse is not built. Run <code>npm run data:load &amp;&amp; npm run data:transform</code>.</p>}
      {legs?.length === 0 && <p className="notice">No leg on this trip has a lift-served ski day.</p>}
      {legs?.map((leg) => <LegSection key={leg.leg_id} leg={leg} />)}
    </div>
  );
}

/**
 * The Blender render, when one exists. Drawn from get_snow_exposure, the
 * coverage of the ski days and the terrain tiles on disk; the links are to
 * exactly what it was drawn from. The image carries only what reads at a
 * glance, so the per-level detail is listed here from the same JSON. Any leg
 * drawn without terrain is named here, with the reason, so the picture never
 * passes off a schematic as the ground.
 */
function SnowScene({ tripId }: { tripId: string }) {
  const base = `/api/trips/${tripId}/snow-3d`;
  const png = `data/warehouse/3d/${tripId}.png`;
  const json = `data/warehouse/3d/${tripId}.json`;
  if (!existsSync(png) || !existsSync(json)) {
    return <p className="hint">No 3D snow scene yet. Run <code>npm run render:3d {tripId}</code>.</p>;
  }
  type Level = { note: string } | null;
  const scene = JSON.parse(readFileSync(json, 'utf8')) as {
    headline?: { text: string; sub?: string[] };
    ski_day_coverage?: Record<string, { label: string; ski_days: number; counts: { gap: number; covered: number; provided_on_site: number } }>;
    legs?: { leg_id: string; resort: { resort_name: string } | null }[];
    terrain: Record<string, {
      status: 'ok' | 'unavailable'; reason?: string; vertical_exaggeration?: number;
      grid?: { center_m: number }; snow?: { note: string }[]; village?: Level; lowest_lift?: Level; highest_lift?: Level;
    }>;
    terrain_attribution?: string[];
  };
  const entries = Object.entries(scene.terrain ?? {});
  const real = entries.filter(([, t]) => t.status === 'ok');
  const without = entries.filter(([, t]) => t.status !== 'ok');
  const exag = real[0]?.[1].vertical_exaggeration;
  return (
    <figure className="snow-scene">
      <p className="hint">The still version of the explorer above, rendered offline in Blender from the same data. It does not need WebGL.</p>
      <img
        src={`${base}/scene.png`}
        alt={`${scene.headline?.text ?? 'What the trip is missing on its ski days.'} Each ski leg is drawn as real terrain around its matched resort, seen from a three-quarter angle and shaded white above the snow line, with a strip of tiles in front of it: one tile per need on the leg's ski days, coloured gap, covered or provided on site.`}
      />
      <figcaption>
        <strong>{scene.headline?.text ?? 'What the trip is missing on its ski days'}</strong>
        {scene.headline?.sub?.length ? <> {scene.headline.sub.join(' ')}</> : null}
        <br />
        The headline is the <a href={`/trips/${tripId}/coverage`}>coverage page</a>&apos;s own summary, narrowed to the ski days. Each tile
        is one need on a leg&apos;s ski days: a gap, covered by something owned, or provided on site.{' '}
        {real.length > 0 ? (
          <>Real terrain, 10 km x 10 km around each resort, true horizontal scale, heights exaggerated x{exag}. </>
        ) : (
          <>No terrain could be drawn, so the resorts are schematic only. </>
        )}
        Snow lines are low-confidence estimates from snow cover, dashed where they fall inside the area. Drawn from{' '}
        <code>get_snow_exposure</code> and AWS Terrain Tiles:{' '}
        <a href={`${base}/scene.json`}>scene data (JSON)</a> &middot; <a href={`${base}/findings.json`}>snow findings in the trip&apos;s research</a>
        {without.length > 0 && (
          <span className="notice-inline">
            <br />
            Not drawn as terrain: {without.map(([leg, t]) => `${leg} (${t.reason})`).join('; ')}.
          </span>
        )}
        {entries.length > 0 && (
          <ul className="scene-notes">
            {entries.map(([leg, t]) => {
              const cov = scene.ski_day_coverage?.[leg];
              const resort = scene.legs?.find((l) => l.leg_id === leg)?.resort?.resort_name;
              const notes = [...(t.snow ?? []), t.village, t.lowest_lift, t.highest_lift].flatMap((l) => (l ? [l.note] : []));
              return (
                <li key={leg}>
                  <strong>{cov?.label ?? leg}</strong>
                  {cov && <>: {cov.ski_days} ski days; {cov.counts.gap} gap, {cov.counts.covered} covered, {cov.counts.provided_on_site} provided on site</>}
                  {t.status === 'ok'
                    ? <>. Terrain around {resort ?? 'the matched resort'} (dim_resort coordinates, ground {t.grid?.center_m} m){notes.length > 0 && <>: {notes.join('; ')}</>}.</>
                    : <>. No terrain drawn: {t.reason}.</>}
                </li>
              );
            })}
          </ul>
        )}
        {real.length > 0 && scene.terrain_attribution && (
          <span className="attribution"><br />Terrain data: {scene.terrain_attribution.join(' ')}</span>
        )}
      </figcaption>
    </figure>
  );
}

function LegSection({ leg }: { leg: LegConditionsView }) {
  const months = leg.months.map((m) => MONTHS[m - 1]).join(', ');
  return (
    <section className="cond-leg" id={`leg-${leg.leg_id}`}>
      <h2>{leg.leg_id}</h2>
      <p>{leg.location} &middot; {leg.start_date}, {leg.duration_days} days ({months})</p>
      {leg.match.status === 'unresolved' ? (
        <>
          <p className="notice">No resort matched: {leg.match.reason}. Nothing is drawn rather than guessing.</p>
          {leg.match.candidates.length > 0 && (
            <ul>{leg.match.candidates.map((c) => <li key={c.resort_id}>{c.resort_id} {c.resort_name} ({c.match_type}: &quot;{c.matched_text}&quot;)</li>)}</ul>
          )}
        </>
      ) : (
        <>
          <p>Resort <strong>{leg.match.resort_name}</strong> (dim_resort {leg.match.resort_id}): {leg.match.basis}.</p>
          {leg.conditions?.warnings.map((w) => <p key={w} className="error">{w}</p>)}

          <h3>Monthly snow cover, grid cell {leg.facts?.resort.grid_cell_id} (2022 only)</h3>
          <SnowCoverChart cover={leg.facts!.snow_cover} legMonths={leg.months} />
          <p className="hint">Shaded: the leg&apos;s months. Dashed: the month is not in snow.csv (gold counts it as 0%). Ski Resorts, CC BY 4.0.</p>

          <h3>Daily snowfall, {months}, every season on file</h3>
          {leg.daily.length ? (
            <>
              <SnowfallChart daily={leg.daily} legMonths={leg.months} />
              <p className="hint">
                Only reported days are drawn; the line breaks across any day not in the file. &times; marks a base depth
                that was quarantined or nulled. Ski Resorts - Daily Snowfall: <strong>license unknown, local use only</strong>.
              </p>
            </>
          ) : (
            <p className="hint">This resort has no daily snowfall file. Only four North American resorts do.</p>
          )}

          <h3>Research beside the data</h3>
          <table className="cmp">
            <thead><tr><th>Quantity</th><th>Dataset</th><th>Research</th><th>Verdict</th></tr></thead>
            <tbody>
              {leg.conditions!.comparisons.map((c) => (
                <tr key={c.quantity} className={c.verdict === 'disagree' ? 'disagree' : undefined}>
                  <td>{c.quantity}</td>
                  <td>{c.dataset.value ?? '-'}<br /><span className="hint">{c.dataset.field}</span></td>
                  <td>
                    {c.research.length === 0 ? '-' : (
                      <ul>{c.research.map((r, i) => (
                        <li key={i} title={r.excerpt}>{r.value} <span className="hint">({r.topic}, {r.as_of}, conf {r.confidence}{r.refers_to && r.refers_to !== c.dataset.measures ? `; ${REFERENT_LABEL[r.refers_to]}, not compared` : ''})</span></li>
                      ))}</ul>
                    )}
                  </td>
                  <td>
                    {c.verdict.replaceAll('_', ' ')}
                    {c.verdict === 'not_comparable' && <><br /><span className="hint">{c.why}</span></>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {leg.conditions!.comparisons.some((c) => c.dataset.note) && (
            <p className="hint">{leg.conditions!.comparisons.filter((c) => c.dataset.note).map((c) => `${c.quantity}: ${c.dataset.note}.`).join(' ')}</p>
          )}
        </>
      )}
    </section>
  );
}
