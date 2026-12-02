model: fable

Give the web app a clear, polished visual design. Presentation only: no
changes to data, the pipeline, MCP output or vocabulary.

- Pick one direction and apply it everywhere: a quiet alpine look,
  off-white background, slate text, one strong accent colour reserved for
  gaps, a second for "provided on site". Define colours, type scale,
  spacing and radii once as CSS variables in app/globals.css.
- Status colours must mean the same thing on every page: matched,
  short for the trip, gap, provided on site, not needed, low confidence.
- Typography: a distinctive but readable heading face and a clean body
  face, loaded with next/font. Bigger, more confident headings; generous
  whitespace; content in cards.
- A real header with the app name and navigation back to the trips list.
- Home page: trips as cards (name, dates, legs, readiness badge) instead
  of a plain list. Keep the new-trip form working exactly as before.
- Every trip page gets a trip timeline at the top: each leg as a segment
  across the dates, labelled with the place, coloured by its readiness
  (from the readiness function if it exists, otherwise from coverage
  gaps), with a badge like "3 gaps". Clicking a leg scrolls to it or
  filters the page to it.
- Responsive down to a laptop screen; check at 1440 and 1280 px wide.
- Keep every cell button and its aria-label as they are; the demo
  recording depends on them.
- Before finishing, open each page in the running app and look at it.
