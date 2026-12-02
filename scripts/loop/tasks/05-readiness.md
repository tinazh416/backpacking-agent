model: opus

Make the app answer one question well: "Am I ready for this trip, and what
do I still need?" Build it from data that already exists. No model calls,
no new pipeline stage, no new vocabulary values.

1. One readiness function (src/data/readiness.ts), the single source for
   everything below. Per trip it returns:
   - verdict: ready / not ready, and the number of open gaps
   - a buy list: each missing capability with its plain display label,
     which legs and how many days need it, and the existing disposition
     (buy before you go / buy there / rent / provided on site) with the
     basis the pipeline recorded
   - short items: things owned but not in enough quantity for the trip
   - unresolved items: resorts that could not be matched, open questions,
     and research that disagrees with the dataset, each in one line
   - data caveats: the data sources behind the conditions, their dates,
     license notes and quarantined values, from the dataset cards
   - a confidence note: which parts rest on low-confidence findings

2. Trip page: a "Ready to go?" panel at the top showing the verdict, the
   buy list grouped by "before you go / there / rent", and a one-line
   caveat linking to the conditions page. Link to the coverage grid as the
   detail behind it.

3. Checklist export: a download button for the buy list as Markdown (with
   checkboxes) and CSV.

4. MCP:
   - a tool get_readiness(tripId) returning the same data
   - an MCP prompt named "trip-readiness" with a tripId argument, so
     Claude Desktop lists it as a ready-made question: "Am I ready for
     this trip? Use get_readiness first, then get_conditions or
     get_data_quality only if the readiness result says something is
     uncertain. Say what to buy, where, and how sure you are."

5. Tests: the page panel, the export and get_readiness return the same
   items from the same function; a trip with no gaps says ready; low
   confidence items are flagged; unresolved resorts appear as unresolved,
   never as matched.

6. README: a "Demo script" section with the three questions to ask Claude
   in the demo, and what each one shows.
