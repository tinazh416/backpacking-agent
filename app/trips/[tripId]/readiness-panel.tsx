/**
 * "Ready to go?" -- the answer at the top of the trip page. Presentational
 * only: everything it shows is a field of the Readiness object, which comes
 * from readinessFor(), the same function as the checklist export and the MCP
 * get_readiness tool.
 */

import { WHERE_LABEL, type Readiness, type ReadinessItem, type Where } from '../../../src/data/readiness.js';

const GROUPS: Where[] = ['before', 'there', 'rent', 'decide'];

function Line({ i, top }: { i: ReadinessItem; top?: boolean }) {
  const legs = i.legs.map((l) => `${l.label} ${l.days}`).join(', ');
  return (
    <li>
      <strong>{i.display}</strong>
      {top && i.shortfall !== null && i.required !== null && <> &middot; {i.shortfall} more (need {i.required})</>}
      {i.buy_on && <> &middot; {i.buy_on}</>}
      {i.where === 'decide' && <> &middot; {i.disposition_label}</>}
      <span className="hint"> &middot; {i.days} {i.days === 1 ? 'day' : 'days'} ({legs})</span>
      {i.low_confidence && <span className="low-conf" title={i.confidence_note ?? ''}> low confidence</span>}
    </li>
  );
}

export function ReadinessPanel({ r }: { r: Readiness }) {
  const base = `/trips/${r.trip_id}`;
  const dl = `/api/trips/${r.trip_id}/readiness`;
  return (
    <section className={`ready-panel ${r.ready ? 'is-ready' : 'not-ready'}`} aria-labelledby="ready-h">
      <h2 id="ready-h">Ready to go?</h2>
      <p className="verdict">{r.verdict}</p>
      {r.has_plan && (
        <>
          <div className="ready-groups">
            {GROUPS.map((w) => {
              const items = r.buy.filter((i) => i.where === w);
              return items.length ? (
                <div key={w}>
                  <h3><span className="dot st-gap" aria-hidden="true" />{WHERE_LABEL[w]} ({items.length})</h3>
                  <ul>{items.map((i) => <Line key={i.slot} i={i} />)}</ul>
                </div>
              ) : null;
            })}
            {r.short.length > 0 && (
              <div>
                <h3><span className="dot st-short" aria-hidden="true" />Top up: you own some, but not enough ({r.short.length})</h3>
                <ul>{r.short.map((i) => <Line key={i.slot} i={i} top />)}</ul>
              </div>
            )}
          </div>
          {r.provided_on_site.length > 0 && (
            <p className="hint provided"><span className="dot st-provided" aria-hidden="true" />Provided on site, do not pack: {r.provided_on_site.map((p) => p.display).join(', ')}.</p>
          )}
          {r.unresolved.length > 0 && (
            <details>
              <summary>Still unresolved ({r.unresolved.length})</summary>
              <ul>{r.unresolved.map((u, n) => <li key={n}>{u.line}</li>)}</ul>
            </details>
          )}
        </>
      )}
      <p className="caveat">
        <strong>Caveat:</strong> {r.caveat_line}. <a href={`${base}/conditions`}>Snow conditions and sources</a>
      </p>
      <p className="ready-links">
        <a href={`${base}/coverage`}>Day-by-day coverage grid</a> (the detail behind this list)
        {r.has_plan && (
          <>
            {' '}&middot; Download checklist: <a href={`${dl}?format=md`} download>Markdown</a> &middot; <a href={`${dl}?format=csv`} download>CSV</a>
          </>
        )}
      </p>
    </section>
  );
}
