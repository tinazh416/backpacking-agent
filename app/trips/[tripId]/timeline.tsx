/**
 * The trip timeline: every leg as a segment across the dates, sized by its
 * days, coloured by its readiness.
 *
 * Presentational only. A leg's counts are read off the Readiness object --
 * readinessFor(), the function behind the panel, the export and the MCP tool
 * -- so the timeline cannot disagree with them. Dates and day counts are the
 * coverage legs', which is where the grid's own headers come from.
 *
 * No hooks, so it renders on the server and can be handed to a client
 * component as a node.
 */

import type { ReactNode } from 'react';
import type { Coverage } from '../../../src/data/coverage.js';
import type { Readiness } from '../../../src/data/readiness.js';

/** The status colour a leg takes. `none` is a trip with no plan to read. */
export type LegTone = 'gap' | 'short' | 'matched' | 'none';

export interface TimelineLeg {
  leg_id: string;
  label: string;
  first_date: string;
  last_date: string;
  days: number;
  /** Things nothing owned covers, needed on this leg. */
  gaps: number;
  /** Things owned but too few for the trip, needed on this leg. */
  short: number;
  /** Things the leg supplies on site. */
  provided: number;
  tone: LegTone;
}

export function timelineLegs(legs: Coverage['legs'], r: Readiness): TimelineLeg[] {
  const on = (items: { legs: { leg_id: string }[] }[], legId: string) =>
    items.filter((i) => i.legs.some((l) => l.leg_id === legId)).length;
  return legs.map((l) => {
    const gaps = on(r.buy, l.leg_id);
    const short = on(r.short, l.leg_id);
    return {
      ...l,
      gaps,
      short,
      provided: on(r.provided_on_site, l.leg_id),
      tone: !r.has_plan ? 'none' : gaps > 0 ? 'gap' : short > 0 ? 'short' : 'matched',
    };
  });
}

const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** "22-27 Nov", "28 Nov - 4 Dec", "13 Sep". ISO dates in, no Date object: nothing shifts by timezone. */
export function shortDates(first: string, last: string): string {
  const d = (iso: string) => Number(iso.slice(8, 10));
  const m = (iso: string) => MON[Number(iso.slice(5, 7)) - 1] ?? '';
  if (first === last) return `${d(first)} ${m(first)}`;
  if (first.slice(0, 7) === last.slice(0, 7)) return `${d(first)}–${d(last)} ${m(first)}`;
  return `${d(first)} ${m(first)} – ${d(last)} ${m(last)}`;
}

/** The same span with years, for a whole trip: "22 Nov 2026 – 2 Jan 2027". */
export function longDates(first: string, last: string): string {
  const one = (iso: string, year: boolean) => `${Number(iso.slice(8, 10))} ${MON[Number(iso.slice(5, 7)) - 1] ?? ''}${year ? ` ${iso.slice(0, 4)}` : ''}`;
  if (first === last) return one(first, true);
  return `${one(first, first.slice(0, 4) !== last.slice(0, 4))} – ${one(last, true)}`;
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

function Badges({ leg }: { leg: TimelineLeg }) {
  if (leg.tone === 'none') return <span className="badge st-none">no plan yet</span>;
  return (
    <>
      {leg.gaps > 0 && <span className="badge st-gap">{plural(leg.gaps, 'gap', 'gaps')}</span>}
      {leg.short > 0 && <span className="badge st-short">{leg.short} short</span>}
      {leg.gaps === 0 && leg.short === 0 && <span className="badge st-matched">covered</span>}
      {leg.provided > 0 && <span className="badge st-provided">{leg.provided} provided</span>}
    </>
  );
}

function describe(leg: TimelineLeg): string {
  const dates = `${shortDates(leg.first_date, leg.last_date)}, ${plural(leg.days, 'day', 'days')}`;
  if (leg.tone === 'none') return `${leg.label}, ${dates}: no plan yet`;
  const parts = [
    leg.gaps > 0 ? plural(leg.gaps, 'gap', 'gaps') : null,
    leg.short > 0 ? `${leg.short} short for the trip` : null,
    leg.gaps === 0 && leg.short === 0 ? 'everything covered' : null,
    leg.provided > 0 ? `${leg.provided} provided on site` : null,
  ].filter(Boolean);
  return `${leg.label}, ${dates}: ${parts.join(', ')}`;
}

export interface TripTimelineProps {
  legs: TimelineLeg[];
  /** Where clicking a leg goes on this page. Null: this page has nothing for that leg. */
  hrefFor: (legId: string) => string | null;
  /** Said in the header: what a click does here. */
  hint: string;
  /** Why a leg with no link has none, shown on hover. */
  inertReason?: string;
  /** The leg the page is filtered to, if it is. */
  current?: string | null;
  /** A link shown beside the hint, such as "Show all legs". */
  action?: ReactNode;
}

export function TripTimeline({ legs, hrefFor, hint, inertReason, current, action }: TripTimelineProps) {
  if (legs.length === 0) return null;
  return (
    <nav className="timeline" aria-label="Trip timeline">
      <div className="timeline-head">
        <h2>{longDates(legs[0].first_date, legs.at(-1)!.last_date)}</h2>
        <p className="hint">{hint}{action && <> {action}</>}</p>
      </div>
      <ol className="timeline-track">
        {legs.map((leg) => {
          const href = hrefFor(leg.leg_id);
          const body = (
            <>
              <span className="tl-place">{leg.label}</span>
              <span className="tl-dates">{shortDates(leg.first_date, leg.last_date)} · {plural(leg.days, 'day', 'days')}</span>
              <span className="tl-badges"><Badges leg={leg} /></span>
            </>
          );
          return (
            <li key={leg.leg_id} style={{ flex: `${Math.max(leg.days, 1)} 1 0` }}>
              {href ? (
                <a className={`tl-leg st-${leg.tone}`} href={href} title={describe(leg)} aria-current={current === leg.leg_id ? 'true' : undefined}>
                  {body}
                </a>
              ) : (
                <div className={`tl-leg st-${leg.tone} inert`} title={inertReason ? `${describe(leg)}. ${inertReason}` : describe(leg)}>
                  {body}
                </div>
              )}
            </li>
          );
        })}
      </ol>
    </nav>
  );
}
