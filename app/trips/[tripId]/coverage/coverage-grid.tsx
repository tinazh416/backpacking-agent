'use client';

import { useState } from 'react';
import type { Coverage, CoverageCell } from '../../../../src/data/coverage.js';

const STATUS_TEXT: Record<CoverageCell['status'], string> = {
  matched: 'Matched: something you own covers it',
  gap: 'Gap: nothing you own covers it',
  provided_on_site: 'Provided on site: the leg supplies it',
};

const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** Short for the trip: owned and matched that day, but fewer than the trip needs. */
const isShort = (c: CoverageCell) => c.status === 'matched' && (c.shortfall ?? 0) > 0;

/**
 * `focusLeg` narrows the columns to one leg's days and the rows to the needs
 * that fall on them. It hides cells; it never changes one.
 */
export function CoverageGrid({ coverage, missingSlots, focusLeg = null }: { coverage: Coverage; missingSlots: string[]; focusLeg?: string | null }) {
  const [showAll, setShowAll] = useState(false);
  const [picked, setPicked] = useState<CoverageCell | null>(null);
  const at = new Map(coverage.cells.map((c) => [`${c.slot} ${c.day_id}`, c]));
  const legStart = new Set(coverage.legs.map((l) => coverage.days.find((d) => d.leg_id === l.leg_id)?.day_id));
  const missing = new Set(missingSlots);
  const legs = focusLeg ? coverage.legs.filter((l) => l.leg_id === focusLeg) : coverage.legs;
  const days = focusLeg ? coverage.days.filter((d) => d.leg_id === focusLeg) : coverage.days;
  const onFocus = new Set(coverage.cells.filter((c) => c.leg_id === focusLeg).map((c) => c.slot));
  const rows = (showAll ? coverage.slots : coverage.slots.filter((s) => missing.has(s.slot)))
    .filter((s) => !focusLeg || onFocus.has(s.slot));
  const legLabel = (id: string) => coverage.legs.find((l) => l.leg_id === id)?.label ?? id;

  return (
    <>
      <div className="card">
      <div className="cov-controls">
        <ul className="cov-legend" aria-label="Legend">
          <li><span className="cov-cell matched" /> matched</li>
          <li><span className="cov-cell matched short" /> short for the trip</li>
          <li><span className="cov-cell gap" /> gap</li>
          <li><span className="cov-cell provided_on_site" /> provided on site</li>
          <li><span className="cov-cell none" /> not needed</li>
          <li><span className="cov-cell low-key" /> low confidence</li>
        </ul>
        <button type="button" className="cov-toggle" onClick={() => setShowAll((v) => !v)} aria-pressed={showAll}>
          {showAll ? `Show only what is missing (${missing.size})` : `Show all ${coverage.slots.length} needs`}
        </button>
      </div>
      <p className="hint">
        {showAll
          ? `All ${coverage.slots.length} needs, one row each.`
          : `Showing the ${rows.length} needs with a gap or too few for the trip.`}{focusLeg ? ` Narrowed to ${legLabel(focusLeg)}: only needs that fall on its days.` : ''} Click a cell for why it is needed,
        what covers it, and which stage decided.
      </p>
      <div className="cov-scroll" id="grid">
        <table className="cov">
          <thead>
            <tr className="cov-legs">
              <th />
              {legs.map((l) => (
                <th key={l.leg_id} colSpan={l.days} className="leg-start" title={l.leg_id} scope="colgroup">{l.label}</th>
              ))}
            </tr>
            <tr>
              <th />
              {days.map((d, i) => {
                const day = Number(d.date.slice(8, 10));
                const showMonth = i === 0 || day === 1;
                return (
                  <th key={d.day_id} className={legStart.has(d.day_id) ? 'leg-start' : undefined} title={`${d.date} (${d.day_id})`} scope="col">
                    {showMonth ? <>{day}<br /><span className="mon">{MON[Number(d.date.slice(5, 7)) - 1]}</span></> : day}
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody>
            {rows.map((s) => (
              <tr key={s.slot} id={`row-${s.slot}`}>
                <th scope="row" title={`vocabulary: ${s.slot}`}>{s.display}</th>
                {days.map((d) => {
                  const c = at.get(`${s.slot} ${d.day_id}`);
                  return (
                    <td key={d.day_id} className={legStart.has(d.day_id) ? 'leg-start' : undefined}>
                      {c ? (
                        <button type="button" className={`cov-cell ${c.status}${isShort(c) ? ' short' : ''}${c.low_confidence ? ' low' : ''}`} aria-label={`${s.display}, ${d.date}: ${c.status.replaceAll('_', ' ')}`}
                          aria-pressed={picked === c} onClick={() => setPicked(c)} />
                      ) : (
                        <span className="cov-cell none" aria-hidden="true" />
                      )}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      </div>
      {picked && (() => {
        const s = coverage.slots.find((x) => x.slot === picked.slot);
        return <CellDetail cell={picked} display={s?.display ?? picked.slot} label={s?.label ?? picked.slot} leg={legLabel(picked.leg_id)} />;
      })()}
    </>
  );
}

function CellDetail({ cell, display, label, leg }: { cell: CoverageCell; display: string; label: string; leg: string }) {
  const short = isShort(cell);
  return (
    <section className="cov-detail" aria-live="polite">
      <h2>{display}, {cell.date}</h2>
      <p className="hint">{leg} ({cell.leg_id}, {cell.day_id}) &middot; vocabulary name <code>{cell.slot}</code> ({label})</p>
      <p><strong>{STATUS_TEXT[cell.status]}</strong>{cell.necessity && <> &middot; {cell.necessity}</>}</p>
      {short && (
        <p className="detail-flag">
          Short for the trip: what you own covers this day, but L4 counts {cell.shortfall} short of the {cell.required ?? '?'} the
          whole trip needs{cell.recommendation ? <> and recommends <code>{cell.recommendation}</code></> : null}.
        </p>
      )}
      {cell.status === 'gap' && cell.recommendation && <p>L4 recommends <code>{cell.recommendation}</code>{cell.shortfall ? <> ({cell.shortfall} needed)</> : null}.</p>}
      {cell.status === 'gap' && !cell.recommendation && <p>This need is not in L4&apos;s gap list, so there is no sourcing advice for it.</p>}
      {cell.confidence !== null && (
        cell.low_confidence
          ? <p className="detail-flag low">Low confidence: L3 gave this need {cell.confidence} (below 0.6).</p>
          : <p className="hint">Confidence {cell.confidence}.</p>
      )}
      <p>{cell.rationale}</p>
      {cell.items.length > 0 && (
        <ul>{cell.items.map((i) => <li key={i.item_id}><code>{i.item_id}</code>: {i.rationale}</li>)}</ul>
      )}
      <p className="hint">
        Need written by <strong>{cell.need_written_by.stage}</strong> at {cell.need_written_by.at} (<code>{cell.need_written_by.key}</code>)
        {cell.status_written_by && <>; matched or not by <strong>{cell.status_written_by.stage}</strong> at {cell.status_written_by.at} (<code>{cell.status_written_by.key}</code>)</>}.
      </p>
    </section>
  );
}
