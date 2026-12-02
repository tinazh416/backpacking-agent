'use client';

/**
 * The interactive trip explorer: a 3D scene of the ski legs, a slider with one
 * stop per trip day, and a panel for the day a marker stands for.
 *
 * Everything shown is read from /api/trips/<id>/explorer. This component
 * holds only the view: which day the slider is on (also kept in ?day=, so a
 * refresh lands on the same day), whether it is playing, and whether the
 * panel is open. three.js is loaded by the dynamic import below, in the
 * browser only, and only when this page is open.
 */

import dynamic from 'next/dynamic';
import { useCallback, useEffect, useMemo, useState } from 'react';
import type { DayStatus, Explorer, ExplorerLeg, ExplorerNeed, ExplorerStop, NeedStatus } from '../../../../src/data/explorer.js';
import { placeLegs } from './explorer-geometry.js';
import type { SceneColors } from './explorer-scene.js';

const Scene = dynamic(() => import('./explorer-scene.js'), {
  ssr: false,
  loading: () => <p className="ex-wait">Loading the 3D scene...</p>,
});

const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const DOW = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const PLAY_MS = 1600;

/** "Sun 29 Nov 2026" from an ISO date, in UTC so nothing shifts by timezone. */
function longDate(iso: string): string {
  const [y, m, d] = [Number(iso.slice(0, 4)), Number(iso.slice(5, 7)), Number(iso.slice(8, 10))];
  return `${DOW[new Date(Date.UTC(y, m - 1, d)).getUTCDay()]} ${d} ${MON[m - 1]} ${y}`;
}

const STATUS_VAR: Record<DayStatus, string> = {
  gap: '--st-gap', short: '--st-short', matched: '--st-matched', provided_on_site: '--st-provided', none: '--st-none',
};
const DAY_STATUS_TEXT: Record<DayStatus, string> = {
  gap: 'something is missing',
  short: 'owned, but too few for the trip',
  matched: 'everything covered',
  provided_on_site: 'only what the leg provides',
  none: 'no needs on file',
};

/** The app's status colours and surfaces, read from the stylesheet so the scene cannot drift from the grid. */
function readColors(): SceneColors {
  const css = getComputedStyle(document.documentElement);
  const v = (name: string) => css.getPropertyValue(name).trim();
  return {
    status: Object.fromEntries(Object.entries(STATUS_VAR).map(([k, name]) => [k, v(name)])) as Record<DayStatus, string>,
    background: v('--panel'),
    ground: v('--ex-ground'),
    snow: '#ffffff',
    snowLine: v('--link'),
    level: v('--muted'),
    village: v('--fg'),
  };
}

function webglWorks(): boolean {
  try {
    const c = document.createElement('canvas');
    return Boolean(c.getContext('webgl2') ?? c.getContext('webgl'));
  } catch {
    return false;
  }
}

type Load = { state: 'loading' } | { state: 'failed'; why: string } | { state: 'ready'; data: Explorer };

export function TripExplorer({ tripId }: { tripId: string }) {
  const [load, setLoad] = useState<Load>({ state: 'loading' });
  const [index, setIndex] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [panelOpen, setPanelOpen] = useState(false);
  const [resetTick, setResetTick] = useState(0);
  const [gl, setGl] = useState<{ ok: boolean; colors: SceneColors } | null>(null);

  useEffect(() => {
    let live = true;
    setGl({ ok: webglWorks(), colors: readColors() });
    fetch(`/api/trips/${tripId}/explorer`, { cache: 'no-store' })
      .then(async (res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}: ${(await res.text()).slice(0, 200)}`);
        return res.json() as Promise<Explorer>;
      })
      .then((data) => {
        if (!live) return;
        // ?day= if it names a day of this trip; otherwise the first day with something drawn.
        const wanted = new URLSearchParams(window.location.search).get('day');
        const drawn = new Set(placeLegs(data).map((p) => p.leg_id));
        const at = data.stops.findIndex((s) => s.day_id === wanted);
        const firstDrawn = data.stops.findIndex((s) => drawn.has(s.leg_id));
        setIndex(at >= 0 ? at : Math.max(0, firstDrawn));
        setLoad({ state: 'ready', data });
      })
      .catch((err: unknown) => { if (live) setLoad({ state: 'failed', why: err instanceof Error ? err.message : String(err) }); });
    return () => { live = false; };
  }, [tripId]);

  const data = load.state === 'ready' ? load.data : null;
  const count = data?.stops.length ?? 0;

  const go = useCallback((i: number) => {
    setIndex(i);
    const day = data?.stops[i]?.day_id;
    if (day) {
      const url = new URL(window.location.href);
      url.searchParams.set('day', day);
      window.history.replaceState(null, '', url);
    }
  }, [data]);

  useEffect(() => {
    if (!playing) return;
    if (index >= count - 1) { setPlaying(false); return; }
    const t = setTimeout(() => go(index + 1), PLAY_MS);
    return () => clearTimeout(t);
  }, [playing, index, count, go]);

  const placed = useMemo(() => (data ? placeLegs(data) : []), [data]);

  if (load.state === 'loading') {
    return <section className="explorer card"><h2>Explore the ski legs in 3D</h2><p className="ex-wait">Reading terrain and coverage from disk...</p></section>;
  }
  if (load.state === 'failed' || !data) {
    return (
      <section className="explorer card">
        <h2>Explore the ski legs in 3D</h2>
        <p className="error">The explorer&apos;s data could not be loaded ({load.state === 'failed' ? load.why : 'no data'}). Nothing is drawn. The still render below does not depend on it.</p>
      </section>
    );
  }
  if (count === 0) {
    return <section className="explorer card"><h2>Explore the ski legs in 3D</h2><p className="notice">This trip has no days on file yet, so there is nothing to step through.</p></section>;
  }

  const stop = data.stops[Math.min(index, count - 1)];
  const leg = data.legs.find((l) => l.leg_id === stop.leg_id)!;
  const scene = leg.scene;
  const drawsSomething = scene?.kind === 'terrain' || scene?.kind === 'schematic';
  const anyDrawn = placed.length > 0;
  const hasTerrain = placed.some((p) => p.scene.kind === 'terrain');

  return (
    <section className="explorer card" aria-label="Interactive 3D trip explorer">
      <div className="ex-head">
        <h2>Explore the ski legs in 3D</h2>
        <p className="hint">
          {anyDrawn
            ? <>Drag to orbit, scroll to zoom, right-drag to pan. Move the slider or press play to step through the trip a day at a time;
              click a day marker for what that day needs.</>
            : <>No leg of this trip has anything to draw in 3D, so there is no scene. The slider still steps through the trip a day at a
              time, and &quot;Day details&quot; lists what each day needs.</>}
        </p>
      </div>
      {data.missing.map((m) => <p key={m} className="notice">{m}</p>)}

      <div className={`ex-body${panelOpen ? ' with-panel' : ''}`}>
        <div className="ex-stage">
          <div className="ex-canvas">
            {anyDrawn && gl?.ok && (
              <Scene data={data} placed={placed} stop={stop} colors={gl.colors} resetTick={resetTick}
                onPick={(i) => { setPlaying(false); go(i); setPanelOpen(true); }} />
            )}
            {gl && !gl.ok && (
              <div className="ex-cover"><div className="ex-card"><h3>3D is not available in this browser</h3><p>WebGL could not be started, so nothing is drawn here. The slider and the day panel still work, and the still render below shows the same data.</p></div></div>
            )}
            {gl?.ok && !drawsSomething && <Cover stop={stop} leg={leg} />}
            {gl?.ok && drawsSomething && <SceneCaption stop={stop} leg={leg} exag={data.vertical_exaggeration} />}
            {gl?.ok && drawsSomething && (
              <button type="button" className="ex-reset" onClick={() => setResetTick((n) => n + 1)}>Reset view</button>
            )}
          </div>

          <div className="ex-controls">
            <button type="button" className="ex-play" aria-pressed={playing}
              onClick={() => { if (!playing && index >= count - 1) go(0); setPlaying((p) => !p); }}>
              {playing ? 'Pause' : 'Play'}
            </button>
            <div className="ex-slider">
              <input type="range" min={0} max={count - 1} step={1} value={stop.index} aria-label="Trip day"
                aria-valuetext={`Day ${stop.index + 1} of ${count}, ${longDate(stop.date)}, ${stop.leg_label}`}
                onChange={(e) => { setPlaying(false); go(Number(e.target.value)); }} />
              <ol className="ex-ticks" aria-hidden="true">
                {data.stops.map((s, i) => (
                  <li key={s.day_id}
                    className={`st-${s.status}${s.ski_leg ? '' : ' elsewhere'}${i === stop.index ? ' on' : ''}${i > 0 && data.stops[i - 1].leg_id !== s.leg_id ? ' leg-start' : ''}`}
                    title={`${longDate(s.date)}, ${s.leg_label}`} />
                ))}
              </ol>
            </div>
            <button type="button" className="ex-open" onClick={() => setPanelOpen(true)} aria-expanded={panelOpen}>Day details</button>
          </div>
          <p className="ex-now" aria-live="polite">
            <strong>Day {stop.index + 1} of {count}</strong> &middot; {longDate(stop.date)} &middot; {stop.leg_label}
            {stop.ski_leg ? <> &middot; {stop.ski_day ? 'ski day' : 'not a ski day'}</> : <> &middot; not a ski leg</>}
            {' '}&middot; <span className={`dot st-${STATUS_VAR[stop.status].slice(5)}`} aria-hidden="true" />{DAY_STATUS_TEXT[stop.status]}
          </p>
        </div>

        {panelOpen && <DayPanel tripId={tripId} stop={stop} onClose={() => setPanelOpen(false)} />}
      </div>

      <Legend exag={data.vertical_exaggeration} hasTerrain={hasTerrain} anyDrawn={anyDrawn} />
      <LegNotes leg={leg} month={stop.month} />
      {hasTerrain && <p className="hint ex-attribution">Terrain data: {data.terrain_attribution.join(' ')}</p>}
    </section>
  );
}

/** What stands where the scene would be, when the day's leg draws nothing. Opaque: no terrain shows through. */
function Cover({ stop, leg }: { stop: ExplorerStop; leg: ExplorerLeg }) {
  const s = leg.scene;
  return (
    <div className="ex-cover">
      <div className="ex-card">
        {s === null && (
          <>
            <h3>{stop.leg_label}</h3>
            <p>Not a ski leg, so no terrain is drawn for {longDate(stop.date)}. The day&apos;s needs are under &quot;Day details&quot;.</p>
          </>
        )}
        {s?.kind === 'unmatched' && (
          <>
            <h3>{stop.leg_label}: not matched, nothing drawn</h3>
            <p>A ski leg, but {s.reason}. Terrain here would be a guess at the place, so there is none. <a href={`#leg-${leg.leg_id}`}>See the candidates that were considered.</a></p>
          </>
        )}
        {s?.kind === 'unavailable' && (
          <>
            <h3>{stop.leg_label}: nothing drawn</h3>
            <p>{s.reason}</p>
          </>
        )}
      </div>
    </div>
  );
}

/** Over the scene's corner: where this is, which month, and where the snow line is. */
function SceneCaption({ stop, leg, exag }: { stop: ExplorerStop; leg: ExplorerLeg; exag: number }) {
  const s = leg.scene;
  if (s?.kind !== 'terrain' && s?.kind !== 'schematic') return null;
  const snow = s.snow.find((x) => x.month === stop.month);
  return (
    <div className="ex-caption">
      <strong>{leg.label}</strong>
      <span>{s.resort.resort_name} (dim_resort {s.resort.resort_id})</span>
      <span>
        {MON[stop.month - 1]}: {snow
          ? <>snow line {snow.level_m} m{snow.estimated ? ', estimated' : ', at or below (reported base depth)'}</>
          : <>no snow line on file, nothing shaded white</>}
      </span>
      {s.kind === 'terrain'
        ? <span>Real terrain, 10 km x 10 km, heights x{exag}</span>
        : <span className="ex-flag">Schematic elevation band, not terrain</span>}
    </div>
  );
}

const GROUPS: { status: NeedStatus; title: string; dot: string }[] = [
  { status: 'gap', title: 'Missing: nothing owned covers it', dot: 'gap' },
  { status: 'short', title: 'Owned, but too few for the trip', dot: 'short' },
  { status: 'matched', title: 'Covered by something owned', dot: 'matched' },
  { status: 'provided_on_site', title: 'Provided on site by the leg', dot: 'provided' },
];

/** The day's needs: the coverage grid's own cells for that day, grouped by status. */
function DayPanel({ tripId, stop, onClose }: { tripId: string; stop: ExplorerStop; onClose: () => void }) {
  return (
    <aside className="ex-panel" aria-label={`Needs on ${longDate(stop.date)}`} aria-live="polite">
      <div className="ex-panel-head">
        <h3>{longDate(stop.date)}</h3>
        <button type="button" onClick={onClose} aria-label="Close day details">Close</button>
      </div>
      <p className="hint">{stop.leg_label} ({stop.leg_id}, {stop.day_id}){stop.ski_leg ? <> &middot; {stop.ski_day ? 'ski day' : 'not a ski day'}</> : null}</p>
      {stop.needs.length === 0 && <p>No needs are on file for this day.</p>}
      {GROUPS.map((g) => {
        const needs = stop.needs.filter((n) => n.status === g.status);
        if (needs.length === 0) return null;
        return (
          <div key={g.status} className="ex-group">
            <h4><span className={`dot st-${g.dot}`} aria-hidden="true" />{g.title} ({needs.length})</h4>
            <ul>{needs.map((n) => <NeedLine key={n.slot} need={n} />)}</ul>
          </div>
        );
      })}
      <p className="hint">
        The same cells as the <a href={`/trips/${tripId}/coverage?leg=${encodeURIComponent(stop.leg_id)}#grid`}>coverage grid</a>, for this one day.
        Short and gap counts are for the whole trip.
      </p>
    </aside>
  );
}

function NeedLine({ need }: { need: ExplorerNeed }) {
  return (
    <li title={need.rationale}>
      <strong>{need.display}</strong>
      {need.necessity && <span className="hint"> {need.necessity}</span>}
      {need.low_confidence && <span className="hint"> &middot; low confidence</span>}
      {need.status === 'gap' && (
        <span> &middot; {need.recommendation ? <>L4 recommends <code>{need.recommendation}</code></> : 'not in the gap list, so no sourcing advice'}</span>
      )}
      {need.status === 'short' && (
        <span> &middot; {need.shortfall} short of {need.required ?? '?'}{need.recommendation ? <>, <code>{need.recommendation}</code></> : null}</span>
      )}
      {need.items.length > 0 && <span> &middot; covered by {need.items.map((i, k) => <span key={i.item_id}>{k > 0 && ', '}<code>{i.item_id}</code></span>)}</span>}
      <span className="ex-stage-tag">
        {need.status === 'provided_on_site' ? `written by ${need.need_stage}` : `need by ${need.need_stage}${need.status_stage ? `, ${need.status === 'gap' ? 'gap' : 'match'} by ${need.status_stage}` : ''}`}
      </span>
    </li>
  );
}

function Legend({ exag, hasTerrain, anyDrawn }: { exag: number; hasTerrain: boolean; anyDrawn: boolean }) {
  if (!anyDrawn) return null;
  return (
    <div className="ex-legend" aria-label="Legend">
      <ul>
        <li><span className="dot st-gap" />day with something missing</li>
        <li><span className="dot st-short" />owned, but too few for the trip</li>
        <li><span className="dot st-matched" />everything covered</li>
        <li><span className="dot st-provided" />only what the leg provides</li>
        <li><span className="ex-key big" /><span className="ex-key small" />large marker: ski day; small: other day on the leg</li>
        <li><span className="ex-key snow" />above the month&apos;s snow line</li>
        <li><span className="ex-key ground" />below it</li>
        <li><span className="ex-key line dashed" />snow line, estimated</li>
        <li><span className="ex-key line solid" />snow line, at or below (reported base depth)</li>
        <li><span className="ex-key line village" />village level</li>
        <li><span className="ex-key line lift" />lowest and highest lift</li>
      </ul>
      <p className="hint">
        {hasTerrain && <>Heights are exaggerated x{exag}; the ground is true scale, 10 km x 10 km around the resort&apos;s coordinates, one height every 100 m resampled from about 27 m tiles. </>}
        Markers stand in date order on a west-east line through the resort&apos;s coordinates: their place on the line is the day&apos;s order, not where the day is spent.
        Resorts are set side by side in trip order; the space between them is not distance. Under the slider, one tick per trip day in
        the day&apos;s colour, faded where the leg is not a ski leg. Nothing else is drawn.
      </p>
    </div>
  );
}

/** The current leg's levels in words, including any that fall outside the area and so draw no line. */
function LegNotes({ leg, month }: { leg: ExplorerLeg; month: number }) {
  const s = leg.scene;
  if (s?.kind !== 'terrain' && s?.kind !== 'schematic') return null;
  const notes: string[] = [];
  if (s.kind === 'terrain') {
    const snow = s.snow.find((x) => x.month === month);
    if (snow) notes.push(`${snow.note}${snow.basis ? ` (${snow.basis})` : ''}`);
    for (const l of [s.village, s.lowest_lift, s.highest_lift]) if (l) notes.push(l.note);
    notes.push(`ground in this area runs from ${Math.round(s.grid.min_m)} m to ${Math.round(s.grid.max_m)} m, ${s.grid.center_m} m at the resort's coordinates`);
  } else {
    notes.push(`no terrain: ${s.reason}`);
    const snow = s.snow.find((x) => x.month === month);
    if (snow) notes.push(`${MON[month - 1]} snow line${snow.estimated ? ' (estimate)' : ''} ${snow.level_m} m (${snow.basis})`);
    if (s.village_m !== null) notes.push(`village level (from the itinerary) ${s.village_m} m`);
  }
  return (
    <p className="hint ex-notes">
      <strong>{leg.label}, {MON[month - 1]}:</strong> {[...notes, ...leg.no_snow_line].join('; ')}.
    </p>
  );
}
