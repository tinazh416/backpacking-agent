model: opus

Make the coverage page (app/trips/[tripId]/coverage) readable for someone
seeing it for the first time.

- Add a summary at the top, computed from the same coverage function the
  grid and the get_coverage MCP tool use: what the trip is missing, on which
  legs, and how many days each gap affects. Example shape: "Missing for the
  ski weeks: insulated waterproof gloves (21 days), ski goggles (19 days),
  warm socks (22 days)." Use the real numbers.
- Default view: only rows with a gap or "short for the trip". A toggle
  button shows all rows.
- Column header: leg names spanning their days, above the dates.
- Legend with four states only: matched, gap, provided on site, not needed.
  Move "short for the trip" and low confidence into the cell details panel.
- Show a plain display label per slot (e.g. "ski goggles" for "eye
  protection rated for snow glare"), with the vocabulary name in the details
  panel. Do not change the vocabulary itself; this is a display mapping only.
- Keep each cell a button with an aria-label that ends in its status, e.g.
  "ski goggles, 2026-11-29: gap". The demo recording clicks cells by it.
- Add or update tests for the summary numbers.
