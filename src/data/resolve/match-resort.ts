/**
 * Entity resolution: which dim_resort row is the place a leg names?
 *
 * Pure function over the leg's location text and the resort list. Tiers, in
 * order, stopping at the first that gives an answer:
 *
 *   exact       the location's place name equals a resort name as published
 *               or as repaired ("Telluride, Colorado" -> "Telluride")
 *   normalized  after lowercasing, removing accents and punctuation, a
 *               resort's whole name, or one named part of a combined ski area
 *               ("Tignes" in "Tignes - Val d'Isere"), appears in the location
 *               as whole words
 *
 * More than one candidate is unresolved, with the candidates listed, unless
 * exactly one of them matched on its whole name and the rest only on a part.
 * That is the Val Thorens rule: resorts.csv lists Val Thorens on its own (74)
 * and inside "La Tania-Val Thorens/Les Menuires/Meribel" (69). The standalone
 * entry is the place; the combined one is an area that contains it.
 *
 * Nothing is guessed. No fuzzy distance, no "closest" name.
 */

export interface ResortRef {
  resort_id: number;
  original_name: string;
  resort_name: string;
  country: string;
}

export type MatchType = 'exact' | 'normalized_full_name' | 'normalized_part';

export interface Candidate {
  resort_id: number;
  resort_name: string;
  match_type: MatchType;
  matched_text: string;
}

export type ResortMatch =
  | { status: 'matched'; resort_id: number; resort_name: string; match_type: MatchType; basis: string; candidates: Candidate[] }
  | { status: 'unresolved'; reason: string; candidates: Candidate[] };

export function normalize(s: string): string {
  return s
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/\?/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

/** The place a location names: before the first comma, without parentheticals. */
export function placeName(location: string): string {
  return location.split(',')[0].replace(/\([^)]*\)/g, '').trim();
}

/**
 * Named parts of a combined area. resorts.csv joins places with "/", "-" and
 * parentheses ("Les Houches-Saint-Gervais-Prarion-Bellevue-Chamonix-"), and
 * also uses "-" inside one place name ("Saint-Gervais"). Splitting on every
 * hyphen over-splits the second kind, which can only add candidates, and more
 * candidates can only make a match unresolved, never wrong. Not splitting
 * would hide the valley's other areas and let one of them win alone.
 */
export function nameParts(name: string): string[] {
  return name
    .split(/[\/()-]/)
    .map(normalize)
    .filter((p) => p.length >= 4);
}

const containsWords = (hay: string, needle: string) => ` ${hay} `.includes(` ${needle} `);

export function matchResort(location: string, resorts: ResortRef[]): ResortMatch {
  const place = placeName(location);
  const exact = resorts.filter((r) => r.resort_name === place || r.original_name === place);
  if (exact.length === 1) {
    const r = exact[0];
    return {
      status: 'matched', resort_id: r.resort_id, resort_name: r.resort_name, match_type: 'exact',
      basis: `location "${place}" equals the resort name`, candidates: exact.map((x) => cand(x, 'exact', place)),
    };
  }

  const loc = normalize(location);
  const candidates: Candidate[] = [];
  for (const r of resorts) {
    const full = normalize(r.resort_name.replace(/\([^)]*\)/g, ''));
    if (full.length >= 4 && containsWords(loc, full)) {
      candidates.push(cand(r, 'normalized_full_name', full));
      continue;
    }
    const part = nameParts(r.resort_name).find((p) => containsWords(loc, p));
    if (part) candidates.push(cand(r, 'normalized_part', part));
  }

  if (candidates.length === 0) {
    return { status: 'unresolved', reason: `no resort name or named part appears in "${location}"`, candidates };
  }
  if (candidates.length === 1) {
    const c = candidates[0];
    return {
      status: 'matched', resort_id: c.resort_id, resort_name: c.resort_name, match_type: c.match_type,
      basis: `only resort whose ${c.match_type === 'normalized_part' ? 'named part' : 'name'} "${c.matched_text}" appears in the location`,
      candidates,
    };
  }
  const full = candidates.filter((c) => c.match_type === 'normalized_full_name');
  if (full.length === 1) {
    const c = full[0];
    const others = candidates.filter((x) => x !== c).map((x) => `${x.resort_name} (${x.resort_id})`).join(', ');
    return {
      status: 'matched', resort_id: c.resort_id, resort_name: c.resort_name, match_type: c.match_type,
      basis: `standalone entry chosen: "${c.matched_text}" is this resort's whole name, while ${others} only contain it as one part of a combined area`,
      candidates,
    };
  }
  return {
    status: 'unresolved',
    reason: `${candidates.length} resorts fit "${location}" equally well; not choosing between them`,
    candidates,
  };
}

function cand(r: ResortRef, match_type: MatchType, matched_text: string): Candidate {
  return { resort_id: r.resort_id, resort_name: r.resort_name, match_type, matched_text };
}
