/**
 * Plain SVG, rendered on the server. Two rules hold everywhere:
 * - a value that is not in the data is drawn as a gap, never filled in;
 * - a quarantined value is drawn as a marked point at what the file said,
 *   not hidden and not used.
 */

import type { DailyPoint } from '../../../../src/data/conditions-view.js';
import type { ResortFacts } from '../../../../src/data/reconcile/dataset.js';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
/** Ski-season order: July first, so a Dec-Jan leg is one span. */
const SEASON_ORDER = [7, 8, 9, 10, 11, 12, 1, 2, 3, 4, 5, 6];

export function SnowCoverChart({ cover, legMonths }: { cover: ResortFacts['snow_cover']; legMonths: number[] }) {
  const W = 480, H = 140, top = 12, bottom = 24, bw = W / 12;
  const y = (pct: number) => top + (H - top - bottom) * (1 - pct / 100);
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="chart" role="img" aria-label="Monthly snow cover, 2022">
      {SEASON_ORDER.map((m, i) => {
        const c = cover.find((x) => x.month === m);
        const x = i * bw;
        const inLeg = legMonths.includes(m);
        return (
          <g key={m}>
            {inLeg && <rect x={x} y={0} width={bw} height={H - bottom + 4} className="leg-band" />}
            {c && c.cover_basis === 'reported' ? (
              <rect x={x + 4} y={y(c.snow_cover_pct)} width={bw - 8} height={y(0) - y(c.snow_cover_pct)} className="bar">
                <title>{`${MONTHS[m - 1]} 2022: ${c.snow_cover_pct}% snow cover (reported, Ski Resorts, CC BY 4.0)`}</title>
              </rect>
            ) : (
              <rect x={x + 4} y={y(100)} width={bw - 8} height={y(0) - y(100)} className="missing">
                <title>{`${MONTHS[m - 1]} 2022: not in snow.csv. Counted as 0% in gold, drawn as a gap here.`}</title>
              </rect>
            )}
            <text x={x + bw / 2} y={H - 8} className="axis" textAnchor="middle">{MONTHS[m - 1]}</text>
          </g>
        );
      })}
      <line x1={0} x2={W} y1={y(0)} y2={y(0)} className="baseline" />
      <text x={2} y={y(100) + 9} className="axis">100%</text>
    </svg>
  );
}

const DAY = 86_400_000;
const t = (d: string) => Date.parse(`${d}T00:00:00Z`);

/** The leg's months as one span inside a given ski season, e.g. 2016-17 + [12, 1] = 1 Dec 2016 .. 31 Jan 2017. */
function window(season: string, legMonths: number[]): [number, number] {
  const start = Number(season.slice(0, 4));
  const ordered = [...legMonths].sort((a, b) => SEASON_ORDER.indexOf(a) - SEASON_ORDER.indexOf(b));
  const yearOf = (m: number) => (m >= 7 ? start : start + 1);
  const first = ordered[0], last = ordered.at(-1)!;
  return [Date.UTC(yearOf(first), first - 1, 1), Date.UTC(yearOf(last), last, 1) - DAY];
}

export function SnowfallChart({ daily, legMonths }: { daily: DailyPoint[]; legMonths: number[] }) {
  const seasons = [...new Set(daily.map((d) => d.ski_season))].sort();
  const known = daily.flatMap((d) => (d.base_depth_cm === null ? [] : [d.base_depth_cm]));
  const max = Math.max(50, ...known, ...daily.map((d) => d.new_snow_cm));
  const W = 480, row = 64, left = 54, H = seasons.length * row + 18;

  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="chart" role="img" aria-label="Daily base depth and new snow by season">
      {seasons.map((s, si) => {
        const [a, b] = window(s, legMonths);
        const x = (d: string) => left + ((t(d) - a) / (b - a + DAY)) * (W - left - 4);
        const y0 = si * row + row - 6;
        const y = (v: number) => y0 - (Math.min(v, max) / max) * (row - 14);
        const pts = daily.filter((d) => d.ski_season === s);
        const segs: string[] = [];
        pts.forEach((p, i) => {
          const prev = pts[i - 1];
          // Connect only consecutive calendar days that both have a known base.
          if (prev && p.base_depth_cm !== null && prev.base_depth_cm !== null && t(p.date) - t(prev.date) === DAY) {
            segs.push(`M${x(prev.date)},${y(prev.base_depth_cm)}L${x(p.date)},${y(p.base_depth_cm)}`);
          }
        });
        return (
          <g key={s}>
            <text x={0} y={y0 - row / 2 + 6} className="axis">{s}</text>
            <line x1={left} x2={W - 4} y1={y0} y2={y0} className="baseline" />
            {pts.map((p) => (
              <rect key={`n${p.date}`} x={x(p.date) - 1} y={y(p.new_snow_cm)} width={2} height={y0 - y(p.new_snow_cm)} className="newsnow">
                <title>{`${p.date}: ${p.new_snow_cm} cm new snow`}</title>
              </rect>
            ))}
            <path d={segs.join('')} className="base-line" />
            {pts.map((p) => p.base_depth_cm !== null ? (
              <circle key={`b${p.date}`} cx={x(p.date)} cy={y(p.base_depth_cm)} r={1.8} className="base-pt">
                <title>{`${p.date}: base ${p.base_depth_cm} cm (reported)`}</title>
              </circle>
            ) : p.quarantined ? (
              <QuarantineMark key={`q${p.date}`} cx={x(p.date)} cy={y(parseInt(p.quarantined.raw_value, 10) || 0)}
                label={`${p.date}: base "${p.quarantined.raw_value}" in the file, not used (${p.quarantined.rule})${parseInt(p.quarantined.raw_value, 10) > max ? '; drawn at the top of the scale' : ''}`} />
            ) : null)}
          </g>
        );
      })}
      <text x={left} y={H - 2} className="axis">{`scale 0 to ${max} cm; bars new snow, line base depth`}</text>
    </svg>
  );
}

function QuarantineMark({ cx, cy, label }: { cx: number; cy: number; label: string }) {
  return (
    <g className="quarantined">
      <path d={`M${cx - 3},${cy - 3}L${cx + 3},${cy + 3}M${cx - 3},${cy + 3}L${cx + 3},${cy - 3}`} />
      <title>{label}</title>
    </g>
  );
}
