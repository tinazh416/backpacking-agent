# Run notes

## Hour one — skeleton

The pipeline runs end to end on `fixtures/trip-learn-french-and-ski.txt`:
6 legs, 42 days, 69 state keys, plain-text report.

    npm run interactive fixtures/trip-learn-french-and-ski.txt

## What is stubbed

Every stage. Nothing calls a model and nothing touches the network.

| Stage | State | What the stub does |
|---|---|---|
| L1 | stub | Hardcoded France itinerary. Records three questions it cannot answer from the text. |
| L2.0 | stub | Hardcoded conditions findings per leg, all `climatology`. Fan-out shape is real: both branches concurrent, all six legs at once. |
| L2.1 | stub | Hardcoded logistics findings per leg. |
| L3 | stub | Hardcoded activity-type to capability-slot map. **The netting is real** and the tool rejects output that violates it. |
| L4 | stub | Hardcoded requirements, gaps and weights. Loads and validates the real wardrobe, computes nothing. |
| L5 | stub | Renders the plan and stops. No conversation, no questions asked. |
| L6 | not built | Specified in spec section 8a. Needs a working L5 first. |

What is real: the store and its key lifecycle, the key builders, the Zod
schemas, the tool handlers and their validation, the tool lanes, and the prompt
files.

## What the tool handlers actually reject

Checked by hand, all seven with usable repair text:

- Rewriting an itinerary that exists (write-once).
- `activity_type` as a string instead of a list.
- Research for a leg L1 never declared.
- `source: forecast` on a leg 82 days out — beyond forecast range.
- A profile entry for a capability the leg supplies on site.
- Re-asking a question already recorded.
- A direct store write to a write-once key.

## Two things the spec got wrong

**1. `equipment_provided_on_site` has no shared vocabulary with L3, and the
mismatch is silent.**

Spec section 9 calls it "a list of capabilities the leg supplies and reclaims"
and says netting it out is the one rule whose violation produces a *wrong*
answer. But nothing constrains those strings to the capability names L3
generates, and netting is string equality. The first run of this skeleton netted
54 instances instead of 72: the leg said `boots`, L3 said `ski boots`, and ski
boots sailed through into the requirements for all three UCPA weeks — precisely
the failure the rule exists to prevent, arriving through the rule itself.

Nothing detects this. The profile looks well-formed, `write_profile` passes, and
the gap list confidently recommends sourcing boots the trip already includes.

Fixing it in the fixture (`boots` to `ski boots`) is a patch, not a fix. Either
the supplied list draws from a closed capability vocabulary, or the spec needs
an explicit synonym map. This should be settled before L3 goes real, because a
model will generate slot names with far more variation than a hardcoded table.

**2. `specs/wardrobe.json` cannot express `rentable_locally`, so the rule
v1.1 added it for still cannot fire.**

Section 9 introduces `rentable_locally` as new in v1.1 and explains exactly why:
"v1's item record could only express buyability — so the rule could never fire
from the data." The wardrobe fixture was not updated. All 38 items carry
`replaceable_locally` and none carry `rentable_locally`, `owned`, or
`consumable`.

So rent-before-buy — an acceptance-criteria rule, and the one the Mount Baker
fixture turns on — still cannot fire from the data in the only inventory file
that exists. The revision closed the gap in the model and left it open in the
fixture.

`itemSchema` marks the three fields optional so the file validates today. That
is a decision to revisit when L4 goes real: optional means the rule silently
does not apply, which is the same failure mode as the first item above.

## Smaller findings

- **The 20-day laundry-free run is not reproducible from L1 alone.** CLAUDE.md
  says to write that test first, using the France fixture's 20-day run across
  four legs. On an honest read of the fixture, all six legs are
  `laundry_access: "possible"` — Chamonix and the UCPA centres are stated
  unknown, and Annecy is "should have a machine", which is `possible`, not
  `frequent`. Treating `possible` as `none` gives one 42-day run, not a 20-day
  one. The 20-day figure depends on L2.1 resolving some of those, so the unit
  test needs a fixed research fixture, not just the trip text.

- **The arrivee-la-veille night has no home in the data model.** The traveller
  sleeps at Val Thorens on the Saturday, but Chamonix's leg runs through that
  day and legs must be contiguous. Recorded as a question and as a day note.

- **UCPA helmets are unconfirmed**, so `helmet` is generated as a requirement
  with confidence 0.35 rather than netted out. Correct behaviour, but it means
  the gap list currently recommends renting a helmet that may be included.

## Next

Build order from BUILD.md, unchanged: L1 real, then L4 real (longest
laundry-free run first, with the unit test), then L3, then L5, then L2.

`npm test` currently finds no test files.
