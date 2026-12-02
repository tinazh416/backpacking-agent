/**
 * Pull comparable numbers out of research prose. Deterministic and narrow: two
 * quantities, each with a unit, and a position word nearby.
 *
 *   elevation_m     "2300m", "~3,200 m"           base | top
 *   snow_depth_cm   "~66cm bottom", "51 cm upper" base | top
 *
 * A position word binds only within the same phrase: not across "or"/"and"
 * ("2100 m or the glacier top" is not a top elevation), and not when it is
 * pointed away from ("above base to 2600m" is not a base elevation).
 *
 * A number with no position word next to it is still returned, with
 * position null, and is never compared: "2000m" on its own could be the
 * village, the lift top or a snow line. Snowfall amounts ("34 cm per week")
 * are not depths and are skipped. Anything this misses shows up as research
 * with no dataset counterpart, which is the safe way to be wrong.
 */

export type ClaimKind = 'elevation_m' | 'snow_depth_cm';
export type Position = 'base' | 'top';

export interface Claim {
  kind: ClaimKind;
  value: number;
  position: Position | null;
  excerpt: string;
}

const BASE_WORDS = ['base', 'bottom', 'village', 'resort level', 'lower'];
const TOP_WORDS = ['top', 'summit', 'highest', 'upper', 'terrain to', 'tops out', 'up to'];
/** Words that end a phrase: a position word on the far side describes something else. */
const BREAKS = [' or ', ' and ', ' but ', ' while ', ' than '];
/** "above base" and "below the top" point away from the word they contain. */
const AWAY = /(above|below|beyond|from) (the )?$/;
const SNOWFALL_WORDS = ['snowfall', 'per week', 'accumulation', 'new snow', 'fresh', 'over ~', 'over '];
const WINDOW = 30;

const ELEVATION = /(?<![\d.,])~?(\d{1,2},\d{3}|\d{3,4})\s?(?:m|metres|meters)\b/g;
const DEPTH = /(?<![\d.,])~?(\d{1,3})\s?cm\b/g;

/** Nearest position word to the number, within the same clause. */
function positionNear(clause: string, start: number, end: number): Position | null {
  let best: { pos: Position; d: number } | null = null;
  const lower = clause.toLowerCase();
  for (const [pos, words] of [['base', BASE_WORDS], ['top', TOP_WORDS]] as const) {
    for (const w of words) {
      for (let i = lower.indexOf(w); i >= 0; i = lower.indexOf(w, i + 1)) {
        const d = i >= end ? i - end : start - (i + w.length);
        if (d < 0 || d > WINDOW) continue;
        const between = i >= end ? lower.slice(end, i) : lower.slice(i + w.length, start);
        if (BREAKS.some((b) => ` ${between} `.includes(b))) continue;
        if (AWAY.test(lower.slice(Math.max(0, i - 12), i))) continue;
        if (!best || d < best.d) best = { pos, d };
      }
    }
  }
  return best?.pos ?? null;
}

export function extractClaims(text: string): Claim[] {
  const out: Claim[] = [];
  for (const clause of text.split(/[.;]\s|\s\/\s|,\s(?=[a-z])/)) {
    for (const m of clause.matchAll(ELEVATION)) {
      const start = m.index!;
      const end = start + m[0].length;
      const around = clause.slice(Math.max(0, start - 12), end + 12).toLowerCase();
      if (around.includes('vertical')) continue;
      const value = Number(m[1].replace(',', ''));
      if (value < 300 || value > 9000) continue;
      out.push({ kind: 'elevation_m', value, position: positionNear(clause, start, end), excerpt: clause.trim() });
    }
    for (const m of clause.matchAll(DEPTH)) {
      const start = m.index!;
      const end = start + m[0].length;
      const after = clause.slice(end, end + 25).toLowerCase();
      const before = clause.slice(Math.max(0, start - 25), start).toLowerCase();
      if (SNOWFALL_WORDS.some((w) => after.includes(w) || before.includes(w))) continue;
      out.push({ kind: 'snow_depth_cm', value: Number(m[1]), position: positionNear(clause, start, end), excerpt: clause.trim() });
    }
  }
  return out;
}
