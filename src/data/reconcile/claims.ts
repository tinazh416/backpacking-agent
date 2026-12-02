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
 *
 * Each positioned claim also says what it measures (`refers_to`), because
 * "base" in research is nearly always the village or resort base, while the
 * dataset's base is the ski area's lowest lift. Same word, different quantity:
 * the comparison reads `refers_to` and calls such a pair not comparable rather
 * than a disagreement.
 */

export type ClaimKind = 'elevation_m' | 'snow_depth_cm';
export type Position = 'base' | 'top';

/** The physical quantity a figure measures, not just where on the mountain it sits. */
export type Referent =
  | 'village_elevation' | 'lowest_lift' | 'highest_lift' | 'mountain_summit'
  | 'base_snow_depth' | 'upper_snow_depth';

export const REFERENT_LABEL: Record<Referent, string> = {
  village_elevation: 'village elevation',
  lowest_lift: 'ski area lowest lift',
  highest_lift: 'ski area highest lift',
  mountain_summit: 'mountain summit',
  base_snow_depth: 'base snow depth',
  upper_snow_depth: 'upper-slope snow depth',
};

export interface Claim {
  kind: ClaimKind;
  value: number;
  position: Position | null;
  /** Null exactly when position is null. */
  refers_to: Referent | null;
  excerpt: string;
}

const BASE_WORDS = ['base', 'bottom', 'village', 'resort level', 'lower', 'lowest'];
const TOP_WORDS = ['top', 'summit', 'highest', 'upper', 'terrain to', 'tops out', 'up to'];
/** Words that end a phrase: a position word on the far side describes something else. */
const BREAKS = [' or ', ' and ', ' but ', ' while ', ' than '];
/** "above base" and "below the top" point away from the word they contain. */
const AWAY = /(above|below|beyond|from) (the )?$/;
const SNOWFALL_WORDS = ['snowfall', 'per week', 'accumulation', 'new snow', 'fresh', 'over ~', 'over '];
const WINDOW = 30;
/** Near a base elevation, these make it the lowest lift rather than the village. */
const LIFT_BASE = /\blowest\b|bottom (lift|station)|base station|valley station|lift[- ]served/;
/** ...unless the figure is explicitly where people stay. */
const PLACE = /village|resort|town|centre|center|lodg|hotel|chalet|accommodation/;
/** A "summit" with none of these near it is a mountain, not the top of the lifts. */
const LIFT_WORDS = /lift|station|ski|piste|terrain|gondola|cable|funicular|chair/;

const ELEVATION = /(?<![\d.,])~?(\d{1,2},\d{3}|\d{3,4})\s?(?:m|metres|meters)\b/g;
const DEPTH = /(?<![\d.,])~?(\d{1,3})\s?cm\b/g;

/** Nearest position word to the number, within the same clause. */
function positionNear(clause: string, start: number, end: number): { pos: Position; word: string } | null {
  let best: { pos: Position; word: string; d: number } | null = null;
  const lower = clause.toLowerCase();
  for (const [pos, words] of [['base', BASE_WORDS], ['top', TOP_WORDS]] as const) {
    for (const w of words) {
      for (let i = lower.indexOf(w); i >= 0; i = lower.indexOf(w, i + 1)) {
        const d = i >= end ? i - end : start - (i + w.length);
        if (d < 0 || d > WINDOW) continue;
        const between = i >= end ? lower.slice(end, i) : lower.slice(i + w.length, start);
        if (BREAKS.some((b) => ` ${between} `.includes(b))) continue;
        if (AWAY.test(lower.slice(Math.max(0, i - 12), i))) continue;
        if (!best || d < best.d) best = { pos, word: w, d };
      }
    }
  }
  return best ? { pos: best.pos, word: best.word } : null;
}

function referentOf(kind: ClaimKind, at: { pos: Position; word: string } | null, near: string): Referent | null {
  if (!at) return null;
  if (kind === 'snow_depth_cm') return at.pos === 'base' ? 'base_snow_depth' : 'upper_snow_depth';
  if (at.pos === 'base') return LIFT_BASE.test(near) && !PLACE.test(near) ? 'lowest_lift' : 'village_elevation';
  return at.word === 'summit' && !LIFT_WORDS.test(near) ? 'mountain_summit' : 'highest_lift';
}

/** The clause text within WINDOW of the number, which is where its position word was looked for. */
const nearText = (clause: string, start: number, end: number) =>
  clause.slice(Math.max(0, start - WINDOW), end + WINDOW).toLowerCase();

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
      const at = positionNear(clause, start, end);
      out.push({ kind: 'elevation_m', value, position: at?.pos ?? null, refers_to: referentOf('elevation_m', at, nearText(clause, start, end)), excerpt: clause.trim() });
    }
    for (const m of clause.matchAll(DEPTH)) {
      const start = m.index!;
      const end = start + m[0].length;
      const after = clause.slice(end, end + 25).toLowerCase();
      const before = clause.slice(Math.max(0, start - 25), start).toLowerCase();
      if (SNOWFALL_WORDS.some((w) => after.includes(w) || before.includes(w))) continue;
      const at = positionNear(clause, start, end);
      out.push({ kind: 'snow_depth_cm', value: Number(m[1]), position: at?.pos ?? null, refers_to: referentOf('snow_depth_cm', at, nearText(clause, start, end)), excerpt: clause.trim() });
    }
  }
  return out;
}
