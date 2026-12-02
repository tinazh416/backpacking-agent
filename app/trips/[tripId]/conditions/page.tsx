import { existsSync, readFileSync } from 'node:fs';
import { notFound } from 'next/navigation';
import { openTripForPage } from '../../../../src/web/data-pages.js';
import { conditionsView, type LegConditionsView } from '../../../../src/data/conditions-view.js';
import { WAREHOUSE_FILE, openWarehouse } from '../../../../src/data/warehouse.js';
import { REFERENT_LABEL } from '../../../../src/data/reconcile/claims.js';
import { SnowCoverChart, SnowfallChart } from './charts.js';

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

  return (
    <main className="wide">
      <p className="crumbs"><a href={`/trips/${tripId}`}>{tripId}</a> / conditions</p>
      <h1>Snow conditions for the ski legs</h1>
      <p className="hint">
        From the warehouse (gold tables) beside the leg&apos;s own research. Missing data is drawn as a gap and never
        filled in; quarantined values are drawn as &times; at what the file said. Hover for values and sources.
      </p>
      <SnowScene tripId={tripId} />
      {legs === null && <p className="notice">The warehouse is not built. Run <code>npm run data:load &amp;&amp; npm run data:transform</code>.</p>}
      {legs?.length === 0 && <p className="notice">No leg on this trip has a lift-served ski day.</p>}
      {legs?.map((leg) => <LegSection key={leg.leg_id} leg={leg} />)}
    </main>
  );
}

/**
 * The Blender render, when one exists. Drawn from get_snow_exposure and the
 * terrain tiles on disk; the links are to exactly what it was drawn from. Any
 * leg drawn without terrain is named here, with the reason, so the picture
 * never passes off a schematic as the ground.
 */
function SnowScene({ tripId }: { tripId: string }) {
  const base = `/api/trips/${tripId}/snow-3d`;
  const png = `data/warehouse/3d/${tripId}.png`;
  const json = `data/warehouse/3d/${tripId}.json`;
  if (!existsSync(png) || !existsSync(json)) {
    return <p className="hint">No 3D snow scene yet. Run <code>npm run render:3d {tripId}</code>.</p>;
  }
  const scene = JSON.parse(readFileSync(json, 'utf8')) as {
    terrain: Record<string, { status: 'ok' | 'unavailable'; reason?: string; vertical_exaggeration?: number }>;
    terrain_attribution?: string[];
  };
  const entries = Object.entries(scene.terrain ?? {});
  const real = entries.filter(([, t]) => t.status === 'ok');
  const without = entries.filter(([, t]) => t.status !== 'ok');
  const exag = real[0]?.[1].vertical_exaggeration;
  return (
    <figure className="snow-scene">
      <img src={`${base}/scene.png`} alt="Real terrain around each matched ski resort, shaded white above the snow line, with contours at the village level and the lift points, and a headline naming what the trip has nothing for on its snow days." />
      <figcaption>
        <strong>What snow means for this trip&apos;s packing</strong>
        <br />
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
    <section className="cond-leg">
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
