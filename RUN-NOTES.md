# Run notes

## Hour one — skeleton

The pipeline runs end to end on `fixtures/trip-learn-french-and-ski.txt`:
6 legs, 42 days, 69 state keys, plain-text report.

    npm run interactive fixtures/trip-learn-french-and-ski.txt

## Stage status

All six stages are real. L1-L5 are the pipeline; L6 is the loop around it.

| Stage | State | What the stub does |
|---|---|---|
| L1 | **real** | One constrained call plus elicitation. Two tools, no web, no wardrobe. |
| L2.0 | **real** | One `query()` per leg with web access. Bounded pool, spawn depth 0. |
| L2.1 | **real** | Same, plus the only route by which a leg's laundry stops being `possible`. |
| L3 | **real** | One call, strict schema, no wardrobe tool in the lane. 747 entries over 42 days. |
| L4 | **real** | Pure functions. Laundry run, quantities, join, dispositions, weights. No model, no network. |
| L5 | **real** | Conversation over the plan. Question budget of 6, enforced in code. |
| L6 | **real** | Re-plan loop. The model picks the stages; the lifecycle rules are code. |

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

## What L1 does on the France fixture

8 tool calls, about $1.22, 42 days across 6 legs. Four questions asked beyond the
three required ones, all deferred in a scripted run and recorded so they are not
re-asked: UCPA helmet inclusion, the week 6 centre, Chamonix and UCPA laundry,
and whether the work accommodation has a desk and call-grade wifi.

Two things it gets right that the stub did not:

- **The arrivee-la-veille night.** The stub split the trip into six clean 7-day
  legs and left the Saturday ambiguous. L1 gives Chamonix 6 days and starts the
  Val Thorens leg on the Saturday as `transit`, which is where the traveller
  actually sleeps.
- **The two ski values stay separate.** Val Thorens is
  `ski_resort_day_beginner`; Tignes, at initie level by then, is
  `ski_resort_day`. That is the one case in the model where competence rather
  than conditions drives the requirement, and collapsing it would have carried
  beginner-grade kit for three weeks instead of one.

`ski_helmet` stays out of `equipment_provided_on_site` on all three UCPA legs,
because inclusion is unconfirmed. Guessing it in would have deleted a real
requirement — the netting rule firing on bad data, which §15 lists as a risk.

## Two rules L1 broke, and how they were fixed

Both showed up on the first real run and neither was caught by code.

**`laundry_access: frequent` for Annecy, on "should have a machine".** The rule
is explicit — a hedge is `possible` — and `possible` is sized as `none`, so the
upgrade does not make the plan slightly optimistic, it makes it short of
something on the leg you were least sure about. The prompt now gives the test as
three worked examples rather than a principle.

**`climate_band: cold_wet_windy` for Annecy**, which spec §9 lists by name under
`cool_wet`. The cause is structural: Zod gave L1 the enum *names* and nothing
else, so neighbouring bands were indistinguishable. The equipment slots had
human labels rendered into the task from the start; the climate bands did not.
They do now, with the evidence behind each value — `CLIMATE_BAND_NOTES`.

Both fixes verified on a rerun: Annecy is `cool_wet` and every leg is
`possible`.

**Still open, and a judgment call rather than a bug:** `professional` is unused.
Christmas Day comes out `[social_evening, city]`, though the description asks
for something presentable for a family Christmas. `social_evening` may well
cover it; the point is that nothing distinguishes them, and `professional` is
one of the three values §9 says a terrain model has no concept of.

## L4

Pure functions in `src/l4/`, no model and no network, in the order the rules
are stated: resolve laundry, longest run, demand per slot, quantities, join,
dispositions, weights.

**37 tests**, the laundry run written first. The case that matters is a run
crossing leg boundaries: three dry legs between two with machines is a 29-day
run, and a per-leg calculation reports the longest single leg -- eight -- and is
wrong by twenty-one days.

Two pieces of data make the join possible without a model:

- `satisfies` on every wardrobe item: which capability slots it can answer, best
  first. Matching is an index lookup, and the score is just position in that
  list, deliberately crude — a score that needs tuning is a judgment call
  wearing a number.
- `SLOT_SIZING` in `src/l4/sizing.ts`: wears between washes, one-per-trip or
  laundry-cycle, and a replaceability fallback for gaps. Every judgment that
  would otherwise need a model is a number stated once and arguable in review.

Quantities are `ceil(days needed inside the run / wears) + 1`. Days *inside the
run*, not the run length and not the trip length: a garment needed on four days
of a twenty-day dry stretch is sized for four.

Two slots had to be added to the vocabulary — `toiletries` and
`device_charging`. Without them the wash kit and the phone charger answered no
capability, so they were never assigned and silently vanished from the weight
sum. Both appear on all six trips.

### Two defects the first real L4 run exposed

**`call_grade_connectivity` came out as `buy_before`.** None of the five
sourcing dispositions apply to a video-call connection. Slots now carry
`not_carried`, and those go to an accommodation section to confirm with the
booking rather than into the gap list.

**`snow_eye_protection` was `buy_before` on a `hard` replaceability default.**
Mountain towns sell goggles. Now `easy`, and it comes out `buy_en_route` sourced
to Chamonix — which is what the trip description says to do.

### What is right on the France fixture

Ski hardware generates **zero gaps** across all three UCPA legs. The dry run is
**42 days across every leg**, which is the true answer while no laundry is
confirmed, and it is why the plan says to confirm laundry before trusting a
count. `buy_en_route` items name Chamonix as the sourcing window.

`ski_helmet` comes out `buy_before` rather than `rent`, and that is the rule
working: rent-before-buy applies to a **single-leg** need, and the helmet is
needed on three. Renting one three times is worse than owning one.

### What is still understated, and why

Carried weight reads about 4.2 kg against a 12 kg ceiling. That is not L4 being
wrong — L3 is still a stub whose slot table never asks for underwear, socks, a
wash kit or the laptop, so there is nothing for L4 to weigh. The number will
roughly triple when L3 is real. Peak daily carry has the same cause.

**Leg count varies run to run** — 5, 6 and 7 across four L1 runs, as it decides
whether two Annecy weeks are one leg or two and whether transfer days stand
alone. Day count, contiguity and coverage are stable; only granularity moves.
The prompt now says a change of role or daily load starts a new leg. BUILD.md's
"6 legs" acceptance line should probably become a range.

## L3, and what the whole pipeline produces

3 tool calls, $2.29, **747 entries over 42 days, zero rejected attempts**. 39
distinct slots; 601 required, 117 recommended, 29 optional.

Wardrobe-agnostic is structural rather than instructional. The lane holds no
wardrobe tool, so there is nothing to read. `capability_needed` is the
`EquipmentSlot` enum, so a product name cannot be expressed. There is no
quantity field anywhere in the payload, so a count cannot be stated by accident.
If the prompt were ignored entirely, all three still hold.

Ski hardware generates **zero gaps** across the UCPA legs, and no supplied slot
appears in the profile on its own leg.

### The number that mattered, and the defect it exposed

Carried weight came back **10,660 g against a 12,000 g ceiling** — "within
capacity by 1,340 g". That was wrong, and flatteringly so.

Carried counted only items already owned. The gap list asks for **117 more
units** across 17 gaps: 36 pairs of underwear, 19 socks, 12 baselayer tops. Add
them and the plan is **22,490 g against 12,000 g — 10.5 kg over**.

So a plan needing nearly twice the bag reported spare room. That is acceptance
criterion 10 failing in the direction nobody notices: not a list silently
trimmed, a ceiling silently under-measured.

Fixed. `WeightReport` now carries `carried_grams`, `projected_grams` and
`unweighed_gap_items`, and the capacity check runs against the projected total.
Gap items with no comparable owned item are counted and reported rather than
estimated — 15 of them here — because an invented weight would make the check
look more precise than it is.

While fixing it, `shortfall` and `required` moved onto the `Gap` record. They
were being parsed back out of the reasoning prose with a regex, which is the
kind of thing that works until someone rewords a sentence.

### Why the quantities are enormous, and why that is right

43 underwear, 25 socks, 21 everyday tops. These are not bugs. The dry run is
**42 days across all six legs**, because no laundry has been confirmed anywhere:
L1 may only write `possible`, `possible` sizes as `none`, and L2.1 is still a
stub that correctly declines to invent a confirmation.

The plan is telling the truth about what the evidence supports. It is also,
correctly, the loudest possible argument for answering the deferred laundry
question. Confirming the two Annecy weeks alone cuts the run from 42 days to 20.

## The full pipeline, all four stages real

France fixture, end to end. L1 $1.28, L2 $15.14, L3 $3.35.

| | before research | after research |
|---|---|---|
| longest laundry-free run | 42 days, 6 legs | **14 days, 2 legs** (Val Thorens -> Tignes) |
| projected packed weight | 22,490 g | **12,830 g** |
| over a 12,000 g ceiling | 10,490 g | **830 g** |

L2.1 resolved five of six legs -- Chamonix, both Annecy weeks and the New Year
centre -- which broke the single 42-day stretch into a 14-day one over the two
UCPA weeks that genuinely have nothing. That is the whole argument for research
in one line: the plan went from 10.5 kg over to 830 g over on evidence alone,
without a single requirement being cut.

Both contradictory resolutions surfaced rather than being settled quietly:

    CONFLICT  leg-3-tignes: research says possible and occasional on the same date
    CONFLICT  leg-5-annecy-christmas: research says occasional and frequent on the same date

Ski hardware still generates zero gaps.

### The zero bug

The first full run sized **everyday_socks at 0** while the profile asked for them
on twenty days. Four more slots the same.

Quantities were sized from days needed *inside the trip's single longest dry
run*. Anything not needed during that particular fourteen-day window scored
zero, and a plan that tells someone to pack no socks is worse than one that
tells them to pack forty.

Two fixes, because there were two causes:

- **Per-slot dry runs.** `slotDryRun` walks the trip counting only days that
  need the slot, resetting on a laundry day. The trip-level run is the special
  case where a slot is needed every day. This fixed the slots needed outside
  the window.
- **A floor of one.** Four slots were still zero after that, correctly: they are
  only ever needed on days that also have laundry, so their own run really is
  zero. But washable-between-every-use means one in use and one spare, not none.
  Anything the profile asks for at all now floors at one before the buffer.

Five regression tests, including the exact shape of the original failure. 47
tests total.

### Still not built

L5 is a stub: it renders the plan and stops rather than asking anything. L6 is
specified in spec §8a and not started.

## L5 and L6

**L5** is a conversation, not a printout. Four tools, and four things enforced in
code rather than asked for: one question per call, a question already asked is
never re-asked, a budget of six, and a decision without reasoning is rejected by
the schema.

First real run: 6 tool calls, $0.87, 2 of 6 questions spent, 3 decisions. The
one worth quoting, because it is the stage doing its job:

> Confirmed: washer/dryer in the unit at Chamonix. *"Note for downstream: this
> does NOT shorten the 14-day binding dry run (28 Nov - 11 Dec, Val Thorens ->
> Tignes)."*

It confirmed something and then worked out that confirming it changes nothing,
because the binding constraint is the two UCPA weeks.

**L6** completed a pass: 2 tool calls, $0.23, one re-plan. Its own reasoning is
the artefact worth keeping:

> Not L2.0: laundry is a supply fact, not a demand fact. Nothing changed about
> the weather or the activity, so what any day requires is identical.
>
> Not L3: a washer changes how many of a thing to carry, never whether the day
> calls for it.

That is the judgment the stage exists for, and nobody wrote it down in advance.

### Three defects the first L5/L6 run exposed

**1. The never-re-ask guard keyed on question_id.** L5 asked *"Do both pairs need
to travel, or can the hiking boots be your only footwear?"* twice, as
`footwear-two-pairs` and `footwear-two-pairs-2`. Rationing questions has to mean
rationing the questions, not the identifiers; `askUser` now also matches on
normalised question text.

**2. Decisions did not replay into the arithmetic.** CLAUDE.md says `DECISION#*`
must "replay into L4". It did not, and could not: a decision was
`{subject, choice, reasoning}` in free text, and nothing downstream can read
"there is a washer/dryer in the unit". Checked against the real state: **three
decisions on file, none of them actionable**, and L4 still read `occasional` for
Chamonix from research while the traveller had confirmed better.

Decisions now carry an optional `resolves` block in the same shape research
uses, and a decision **outranks research** — someone who phoned the
accommodation beats an inference from a booking page, whatever its `as_of`.
Five tests, including the inert-prose case that started it.

**3. The re-plan runner accepted a stage it cannot run.** L6 asked for L2.1
scoped to Chamonix; the runner only handles L3 and L4, ran neither for L2.1, and
reported plain success. So the model believed a laundry finding had been
appended when none had. It now says what it did not run and why.

### The L2.1 blast-radius defect, and the fix

L6 asked for L2.1, `withDownstream` forced L3 along with it, and L3 re-ran for
$3.17 — producing 599 entries where the first pass produced 862 — *after L6 had
explicitly reasoned that L3 should not run*. The coarse rule overrode the
correct judgment and churned the profile.

The cause was treating a research branch as one thing. L2.1 produces changes
with different blast radii: laundry changes how many of a garment to carry and
never whether the day calls for it, while supplied equipment changes what the
profile has to subtract. Same branch, different reach.

Reach is now a property of the finding. `FINDING_EFFECTS` in
`src/l6/invalidate.ts`:

| Effect | Reaches | Topics |
|---|---|---|
| `demand` | L3, L4, L5 | `conditions:*`, `logistics:accommodation` |
| `netting` | L3, L4, L5 | `logistics:inclusions`, `logistics:supplied` |
| `quantities` | **L4, L5** | `logistics:laundry` |
| `sourcing` | **L4, L5** | `logistics:rental`, `logistics:retail` |

L6's `replan` tool now takes `changed_topics` and derives the stages: the model
says what changed, code says how far it goes. A `classify_topic` tool lets it
check first, and an unrecognised topic reaches everything — a made-up slug is
the expensive option, not the safe one. L2.0 and L2.1 were dropped from the
replannable set entirely, since the runner never could run them.

### The loop, verified end to end

One scripted answer confirming coin-operated machines at UCPA Val Thorens — a
leg *inside* the binding run, chosen because Chamonix already counted as having
laundry and could not have moved anything.

| | before | after |
|---|---|---|
| laundry-free run | 14 days, 2 legs (Val Thorens -> Tignes) | **8 days, 1 leg** (New Year week) |
| projected packed | 12,780 g | **11,080 g** |
| over a 12,000 g ceiling | 780 g over | **within, by 920 g** |
| gaps | 14 | 13 |
| decisions carrying `resolves` | 0 of 3 | **1 of 5** |
| profile | 599 entries | **599 entries, untouched** |

L6 classified it `logistics:laundry` and reached **L4 and L5 only**, for $0.21.
Its own words: *"That is logistics:laundry and nothing else."* The profile was
not regenerated, which is the whole point — the previous behaviour would have
spent another $3 to arrive at the same 599 entries.

> **Correction.** This said "re-ran L4 and L5". Only L4 ran. `makeReplanRunner`
> has never run L5, and the line was printed from the *planned* stage set under
> the word "re-ran" — the pass recorded `plan.stages`, not what executed, and
> nothing compared the two. The $0.21 was L6's own classification call. See
> "The L6 three-way mismatch" below.

The chain that had never worked before: L5 recorded a decision carrying
`resolves: {laundry_access, leg-2-val-thorens, occasional}`, L4 read it and gave
it precedence over the `possible` still sitting in research, the binding run
collapsed from fourteen days to eight, and underwear went from 15 to 9. A
confirmation from the traveller reached the arithmetic for the first time.

## Decisions with three targets

`resolves` is a discriminated union on `target`, because there are three kinds
of thing L4 works out and a traveller can overrule.

| `target` | Settles | Overrides | Reaches |
|---|---|---|---|
| `leg_field` | a fact about a leg (`laundry_access`) | research on the same field | quantities: L4, L5 |
| `gap_disposition` | what to do about a short capability | the sourcing rules, **including no-substitute** | sourcing: L4, L5 |
| `slot_assignment` | which owned item answers a slot, or `null` for unfilled | the match scoring | sourcing: L4, L5 |

Letting a decision beat `replaceable_locally: "no"` is deliberate. That rule
sends things to `buy_before` unconditionally because buying abroad usually is
not possible; a person talking about their own kit may know better, and the
override records who decided and why. `item_id: null` yields `accept_risk` with
the decision named — "it stays unfilled" is a disposition, not a missing answer.

All narrowing lives in `src/l4/decisions.ts`, which also reads the pre-union
shape. The decision already on disk carried `{field, leg_id, value}` with no
`target`, and dropping a human-authored record to a schema change is the data
loss the write-once rules exist to prevent.

**93 tests**, run before spending anything: per target, the precedence path, and
a decision surviving `applyInvalidation` dropping every regenerable key and
still driving the answer on the recompute.

### Verified live: rent rather than buy

`ski_helmet` was `buy_before` — needed on three legs, so rent-before-buy could
not fire on its own. One volunteered sentence about hiring one at the centre:

| | before | after |
|---|---|---|
| `ski_helmet` | `buy_before` | **`rent` @ leg-2-val-thorens** |
| dispositions | 4 buy_before, 0 rent | **3 buy_before, 1 rent** |
| profile | 599 entries | **599, untouched** |
| decisions actionable | 1 of 5 | **2 of 8** (one legacy, one `gap_disposition`) |

L6 classified it `sourcing` and re-ran L4 and L5 only, $0.22. The gap came back
from the recompute still saying `rent`, with the reasoning naming the decision —
which is the whole test: a decision that survived the store but not the rerun
would be no better than prose.

The legacy `leg_field` decision was read correctly alongside the new one, so the
union did not cost anything already recorded.

### Two things that run surfaced

**L5 acted on something it was not asked about.** Both questions that turn were
about laundry and presentable clothing; the helmet sentence answered neither,
and L5 recorded it anyway as a `gap_disposition` while correctly refusing to
treat it as an answer to either question. That is the right instinct, but it
happened by luck of the answer text rather than by design: **L5 has no channel
for the traveller to say something unprompted.** A real conversation opens with
the person volunteering something, and the stage can currently only ask.

**`sourcing_window` is a single leg, and rentals are per-centre.** L5 caught this
itself: booking a helmet at Val Thorens covers leg 2 only, and Tignes and the
New Year centre each need the same arrangement or the helmet has to travel. The
field cannot express "arrange this on each of these three legs", so the caveat
lives in prose where nothing downstream can act on it.

## inventory_update, and the volunteer channel

A fourth target, and a way for the traveller to say something nobody asked
about.

**`inventory_update`** treats `specs/wardrobe.json` the way `leg_field` treats
research: the file is a baseline someone maintains by hand, and it is out of
date the moment they buy something. Three actions -- `acquired`,
`no_longer_available`, `quantity_changed` -- and the later decision wins.

An acquired item the file has never heard of must carry `attributes` including
`satisfies`, or the handler refuses it and says why: without a weight it cannot
be counted against the bag, without slots it answers no requirement. The effect
is `sourcing`, so it reaches L4 and L5 and never L3 -- acquiring something
changes what you own, not what the day demands.

**The volunteer channel.** L5 now checks every reply for anything beyond the
answer, with `classify_statement` to see which target a statement maps to and
`record_open_statement` for one that maps to none. An unclassifiable statement
becomes a `QUESTION#*` with `status: "open"` -- raised by the traveller rather
than asked by the agent, and free of the question budget.

That last part is the point rather than a fallback. Classifying something,
finding no home for it and moving on is the same loss as never looking, with a
step in front that resembles diligence.

**109 tests**, run before spending: per action, precedence over the file,
non-mutation of the input, the refusal path with its repair text, and an
`inventory_update` surviving `applyInvalidation` and still correcting the
wardrobe afterwards.

### Verified live

One reply carrying three things: an answer, a purchase, and a worry.

| | before | after |
|---|---|---|
| `insulated_waterproof_gloves` | `buy_before`, short 1/1 | **gone** -- matched by `gloves-ski-insulated` |
| gaps | 13 (3 buy_before) | **12 (2 buy_before)** |
| projected packed | 11,080 g | 11,330 g (the gloves are now real carried weight) |
| open questions | 0 | **1** |
| profile | unchanged | **unchanged** |

L5 spent 2 of 6 questions, recorded 11 decisions and 1 open statement, $0.87.
L6 classified the acquisition as `sourcing`, re-ran L4 and L5 only, $0.26.

The decision it wrote is worth reading, because none of it was dictated:

> Criticality A because the profile marks insulated waterproof gloves required
> across three alpine_winter_high legs. replaceable_locally hard, on the
> traveller's own account that resort-shop replacement is not available at a
> sane price, which is consistent with the research finding that put this in
> buy_before.

And the ETIAS worry, which maps to nothing:

> Border-entry authorisation is not a packable capability and maps to none of
> the four decision targets.

Recorded as `open-etias-timing` rather than dropped.

Note the projected weight went **up** by 250 g, and that is correct. The gloves
were a gap with no comparable owned item, so they carried no weight in the
projection; owning them makes them real carried weight. The plan is more honest
and slightly heavier, which is the right direction for both numbers.

## The Kilimanjaro fixture

`fixtures/trip-kilimanjaro.txt`. Added as a third acceptance fixture. Nothing
has been run against it yet and no vocabulary has been widened for it -- a
fixture needing a value that is not there is a finding to record, so here they
are.

### What it exercises that already works

`hub_and_spoke` fits: Moshi holds the full inventory, the mountain and the
safari carry subsets. The rent-before-buy rule answers the traveller's own
headline question without any change -- the outfitter's rentals (down jacket,
four-season bag, mat, poles, gaiters, duffel) are needed on **one leg**, which is
precisely the single-leg condition, so they should come back `rent` while
anything spanning Moshi, mountain and safari should not. Supplied items (tent,
cooking, meals, water treatment, toilet, mess) net out and must generate no gap
of any disposition.

It should raise **no scope flag**. The route needs no technical skill, and owning
nothing rated for -20C is a gear gap rather than a competence one. Mount Baker
flags and this does not; a run that flags both has lost the distinction.

### The gap that matters: two bags that behave differently

`daily_load` is one value per leg. On the mountain there are two carries at once:

- a **duffel**, portered, hard limit **15kg**, and *inaccessible between camps* --
  it arrives in the evening
- a **daypack**, carried all day, which must hold anything needed between
  breakfast and camp

`daypack_only` records what is carried and nothing else. It cannot say the duffel
exists, that it has its own ceiling, or that its contents are unavailable for
ten hours a day. So the fixture's most concrete instruction -- *prescription
altitude medication and the first aid kit must be in the daypack, not the
duffel* -- **cannot be expressed in the data model at all**. Neither can the
15kg limit: `Trip` has a single `bag_capacity_grams`, and this trip has three
ceilings (airline, duffel, daypack).

This is the France `daily_load` insight one step further, and it wants a model
decision rather than a quiet enum addition. A sketch, not a commitment: carries
as a first-class list per leg, each with a capacity and an accessibility window,
with requirements assigned to one.

### Vocabulary the fixture wants and does not have

Recorded, **not added**:

- **`elevation_band`** stops at `alpine`, which currently covers Val Thorens at
  2,300m. Uhuru is 5,895m with half the oxygen of sea level. One value cannot
  carry both.
- **`climate_band`** has no moorland band (3,500-4,000m, strong sun by day,
  freezing at night) and nothing for extreme altitude. `cold_altitude` is n=1
  from Acatenango at 3,976m -- a reasonable match for the alpine desert section
  and a poor one for the summit.
- **Equipment slots** missing: `headlamp` (a midnight start, and safety-critical),
  `trekking_poles` (`ski_poles` is not the same slot), `gaiters`,
  `porter_duffel`, insulated water carry (the fixture says bottles and hoses
  freeze), and expedition-weight insulation -- a -20C down jacket is not the
  `insulating_midlayer` slot. A portable toilet is supplied and so needs a slot
  purely to be nettable.
- **Safari** collapses to `day_tour`, losing neutral colours, dust and long
  hours seated. Two days of it, which is the fixture's own argument against
  carrying anything safari-specific.

### One rule that will misfire

`rentable_locally` and `typically_rentable` are global properties. Moshi is
explicitly a cheap rental market and the mountain is nowhere at all, so
rentability is per-leg here. Research can resolve laundry through `resolves`,
but that field only accepts `laundry_access`. Rentability has no equivalent
channel, so L2.1 cannot tell L4 what Moshi is for.

## Two things the spec got wrong

**Both are now fixed.** They are kept here because the reasoning is what matters
and both are the same class of failure: a rule that only exists in prose.

**1. `equipment_provided_on_site` had no shared vocabulary with L3, and the
mismatch was silent.**

Spec section 9 calls it "a list of capabilities the leg supplies and reclaims"
and says netting it out is the one rule whose violation produces a *wrong*
answer. But nothing constrains those strings to the capability names L3
generates, and netting is string equality. The first run of this skeleton netted
54 instances instead of 72: the leg said `boots`, L3 said `ski boots`, and ski
boots sailed through into the requirements for all three UCPA weeks — precisely
the failure the rule exists to prevent, arriving through the rule itself.

Nothing detects this. The profile looks well-formed, `write_profile` passes, and
the gap list confidently recommends sourcing boots the trip already includes.

Fixing it in the fixture (`boots` to `ski boots`) was a patch, not a fix.
**Resolved:** `EQUIPMENT_SLOTS` in `src/types.ts` is a closed vocabulary of 57
function-named slots. Both producers draw from it, Zod rejects anything else,
and netting is set membership. Recorded in spec §9.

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

**Resolved:** all 38 items now carry `rentable_locally`, and the schema makes it
**required** rather than optional — optional means the rule silently does not
apply, which is the same failure mode as the first item.

One thing the field alone does not fix: rent-before-buy fires on *gaps*, and a
gap has no `Item` record to read. Each slot therefore carries a
`typically_rentable` default, which L2.1 research overrides per leg.
`owned` and `consumable` are still absent from the fixture and still optional.

## The L1 deadlock, and the three things that made it one

An interactive run on the France fixture ended with `L1 finished without a
successful write_itinerary call`. The model's own postmortem in the transcript
was wrong — it concluded its first call had created a trip record before
rejecting the legs — so the chain is worth writing down.

L1 asked its questions, got all three answered, then sent `write_itinerary` with
an empty `legs` array. Four calls later it stopped, correctly, because nothing
it could send would be accepted. Three separate defects, each survivable alone:

**The MCP layer rejected the payload, not the handler.** `tool()` validates tool
input against the declared shape *before* the handler runs, and its rejection is
a raw Zod dump. Measured on the real boundary: **76,452 characters** for one
empty `legs` array, against 140 from `parseOr`. None of `compactIssue`'s
collapsing applies — that code only ever ran on payloads the MCP layer let
through, which for a bad enum is none of them. The convention in CLAUDE.md says
the error text *is* the repair instruction; on this path there was no repair
instruction, just schema internals.

The fix is `lenient()` in `schemas.ts`: `.catch()` makes a schema unable to
fail, so the raw value passes through to the handler. The generated JSON Schema
is unchanged — same enums, same `minItems`, same item shapes — so the model sees
the identical contract. Only the rejecting authority moves. Every stage's tool
now declares a `*ToolShape` instead of a `*Schema.shape`.

**The write-once message told the model to do the one thing it cannot.** State
from an earlier successful run was still on disk, so the second call was
rejected with "A change to the itinerary itself is a new trip. Use a different
trip_id." L1 cannot: the caller fixes the trip_id, `readBack` reads under the
caller's id, and `ask_user` writes under it too. The model followed the advice
anyway — it was the only instruction on offer — and wrote under
`trip-learn-french-and-ski-v2`.

**The trip_id was read off the payload.** So the fork was accepted, and the
elicitation check then looked for answers under `-v2`, where there were none.
The model re-asked all three; `ask_user`, keyed on the *caller's* id, found them
already answered and returned them without writing anything under `-v2`. Write,
reject, ask, no-op, write. No exit.

`write_itinerary` now takes the caller's `tripId` and refuses a payload that
disagrees, naming the value to use. The write-once and deferred-elicitation
rejections now say to stop calling rather than to try again — a rejection that
cannot be repaired has to say so, or it is an instruction to loop.

And `runL1` checks for an existing itinerary *before* the query: re-running a
fixture now returns what is on disk in 7ms instead of spending a conversation,
the traveller's time on questions already answered, and a few dollars to reach a
rejection no payload can clear.

One related hole, closed at the same time: the three required elicitations are
now forced non-deferrable in the handler, whatever the model marks them. A
deferred required question is never re-asked and `write_itinerary` refuses the
itinerary without it, so accepting the deferral wedges the stage several calls
later, at a rejection nothing can repair.

`tests/write-itinerary.test.ts` covers all of it — twelve tests, mostly on the
message text, because that is the part that was load-bearing and wrong.

## The tool that was never there

The L2 fan-out on the France fixture ended with `leg-1-chamonix` L2.1 reporting
"success" and recording nothing: `mcp__l2__write_research` was "not attached to
this session". The first diagnosis blamed the environment. A run launched from
inside Claude Code handed each stage the parent session's variables, and those
were said to have hidden the tool behind the parent's deferred-tool registry.
`env.ts` was written to strip them, with a claim that the L2.0 calls "invoked it
blind and it worked".

The transcripts say otherwise. Every `write_research` call in them, L2.0
included, came back `No such tool available`, and not one was ever accepted.
The one call made *after* the environment fix went the same way.

Probing `query()` directly, and reading the `init` message before any model
turn, settled it:

- A trivial tool registers and can be called under every combination tried:
  `tools` as the preset, `[]` or `['WebSearch','WebFetch']`, environment
  inherited or stripped, `alwaysLoad` on or off, Haiku or Opus, four calls at
  once. None of the variables the first diagnosis blamed made any difference.
- The same server with the real `researchBatchToolShape` connects and lists
  **zero tools**. With `researchBatchSchema.shape` it lists `write_research`.
- All six `*ToolShape` exports fail identically: `z.toJSONSchema` throws
  "Dynamic catch values are not supported in JSON Schema".

The cause is one line in `lenient()`, which came in with the L1 deadlock fix
above. To find a JSON Schema default, Zod calls the catch function with no
argument. `({ value }) => value` destructures `undefined` and throws, so the
schema is unrepresentable, and the SDK's MCP server swallows that and lists
nothing. So since that fix, L1, L2, L3, L5 and L6 have all run without their
tools. The L1 fix was only ever tested through the handlers, never through the
MCP boundary.

The fix is `(ctx) => ctx?.value`. Zod resolves `required` past a catch in both
`io` modes, so the declared JSON Schema is now exactly the strict one's, which
is what the L1 note above claimed all along. `tests/tool-shapes.test.ts` finds
every `*ToolShape` by name and asserts that.

Two lane findings came out of the same probes. `settingSources: []` does not
stop account-level MCP, so the claude.ai Google Drive connector (`create_file`,
`share_file`) was attached to every stage and callable under
`bypassPermissions`. `strictMcpConfig: true` removes it: Haiku probe went from 14
tools to 3. And every stage server now sets `alwaysLoad`, because `tools`
leaves ToolSearch out and a deferred tool would be unreachable. That is
defensive, not the fix.

`env.ts` stays as hygiene, with its comment corrected.

## Smaller findings

- **The 20-day laundry-free run is not reproducible from L1 alone.** CLAUDE.md
  says to write that test first, using the France fixture's 20-day run across
  four legs. On an honest read of the fixture, all six legs are
  `laundry_access: "possible"` — Chamonix and the UCPA centres are stated
  unknown, and Annecy is "should have a machine", which is `possible`, not
  `frequent`. Treating `possible` as `none` gives one 42-day run, not a 20-day
  one. The 20-day figure depends on L2.1 resolving some of those, so the unit
  test needs a fixed research fixture, not just the trip text.

- **The arrivee-la-veille night.** Raised against the stub, which had split the
  trip into six clean 7-day legs. Real L1 resolved it without being told how:
  Chamonix gets 6 days, the Val Thorens leg starts on the Saturday, and that day
  is `transit`. Contiguity holds and the day belongs where the traveller sleeps.

- **UCPA helmets are unconfirmed**, so `helmet` is generated as a requirement
  with confidence 0.35 rather than netted out. Correct behaviour, but it means
  the gap list currently recommends renting a helmet that may be included.

## Running it

    npm run interactive fixtures/trip-learn-french-and-ski.txt

L1 asks its questions at the terminal. Without a TTY every question defers and
L1 stops rather than defaulting bag capacity — that is intended. For a
reproducible run, supply answers by question_id:

    PACKING_ANSWERS='{"bag-capacity":"40 litre carry-on, about 12 kg loaded", ...}'

Anything not scripted is deferred rather than blocking on a prompt nobody can
answer. That bug — readline waiting forever on a non-TTY — is what killed the
first two attempted runs.


## Parked: test claude-opus-5-5 on L2

Blocked on tooling, not on the model:

    400 Claude Code 2.1.265 does not support this model;
        version 2.1.280 or newer is required.

The installed SDK is `@anthropic-ai/claude-agent-sdk` 0.3.265, which bundles
CLI 2.1.265; 0.3.302 is published. `claude-sonnet-5-5` runs fine on 2.1.265, so
the gate is specific to opus-5-5.

Worth doing because opus-5-5 is the current Opus at $4/$20 per MTok against
opus-5's $5/$25 — cheaper in the same family, which is a different proposition
from the sonnet test, where the saving came out of the findings.

**Do it in this order, or the measurement is worthless.** The opus-5 baseline
below was taken on 2.1.265. Bumping the SDK changes the harness under all six
stages at once, so testing opus-5-5 on a newer CLI would confound the model
change with 37 versions of harness change:

1. `npm i @anthropic-ai/claude-agent-sdk@latest`, note the version
2. Re-baseline opus-5 on one L2.1 leg — the same leg, `L1-chamonix-french-work`
3. Then test opus-5-5 on that leg
4. Compare against step 2, never against the 2.1.265 numbers

`PACKING_L2_MODEL` and `PACKING_L1_MODEL` already exist for exactly this; both
default to `claude-opus-5` and nothing about the defaults changed.

### The opus-5 baseline, 2.1.265, L2.1 on L1-chamonix-french-work

| | opus-5 | sonnet-5-5 |
|---|---|---|
| wall | 176.0s | 46.5s |
| cost | $0.6386 | $0.3595 |
| turns | 14/24 | 10/24 |
| batches | 3 | 3 |
| findings | **10** | **3** |
| laundry resolved | occasional | occasional |

Sonnet was 3.8x faster and 44% cheaper and is **not adopted**. Both carry
per-day confidence so spec §13 passes on the letter, but sonnet dropped the
part the rules depend on: it did not flag in-unit laundry as UNCONFIRMED, it
volunteered no caveat cutting against its own "well-stocked" framing, and it
named no shop. `laundry_access: "possible"` sizes as `none` precisely so an
unconfirmed machine cannot produce short kit — opus wrote the caveat that
protects that, sonnet wrote the reassurance that does not.

### What the baseline also settled

- **L2 does not hit `MAX_TURNS_PER_CALL`** (14/24, 10/24). The cap is not the
  constraint and raising it buys nothing.
- **Per-turn generation is the constraint, not search latency.** 12.6s/turn on
  opus against 4.7s/turn on sonnet, same leg and same searches to make. Search
  is an external cost that does not care which model asked; if waiting
  dominated, the two would be close.
- **`duration_api_ms` cannot be used to separate thinking from waiting.** It
  measured 192.3s against 176.0s of wall clock on that call, because it sums
  overlapping model requests. Subtracting it from wall time gives a negative
  wait. The telemetry counts WebSearch/WebFetch invocations directly instead.


## The spec was wrong about L6, and said so two paragraphs later

§8a described L6 as choosing which stages to re-run:

> 3. **Decide** — choose the minimum set of stages to re-run.
>
> **The model owns step 3.** No table maps user responses to stage sets.

That is not what was built, and the contradiction was inside the same section.
The next heading, *What a change reaches*, opens with "L6 names **what
changed**, not which stages to run" and then prints the table — `demand`,
`netting`, `quantities`, `sourcing` — which is `TOPIC_EFFECTS` and
`EFFECT_STAGES` in `src/l6/invalidate.ts`. So §8a asserted there was no table
immediately above the table.

The code has never done what step 3 said. `replan` takes `changed_topics` from
the model; `stagesForTopics` maps them through `effectsForTopic`, and
`withDownstream` adds the rest. The model's judgment is classification. The
reach is a lookup.

**This was the spec being wrong, not out of date.** The two paragraphs were
written at the same time and disagreed on arrival — there was never a version
of the system that matched step 3. Worth recording because the two failures
have different fixes: out of date means the spec lagged a change, and you
update it; wrong means the design was stated two ways and only one was ever
real, and you have to work out which before you can write anything down.

Which one was real is not a coin toss. Step 3 is the more attractive sentence —
a model deciding the minimum work is a better story than a model naming topics
and a lookup table doing the rest. It is also the version that already failed
once in this repo: treating a whole research branch as one blast radius churned
862 profile entries into 599 for $3.17 while L6 reasoned, correctly, that the
profile did not need regenerating. The fix was to make reach a property of the
finding and compute it. Step 3 described the thing that had already been
measured as wrong.

### What changed

- §8a steps 2-4 rewritten: the model names topics, code maps them to stages.
- "The model owns step 3" → "The model owns step 2, not step 3", with the L2
  predictability test pointed at the right step: you should not be able to
  predict which *topics* a correction names, and you should absolutely be able
  to predict which *stages* a named topic reaches. If the second is
  unpredictable, the reach has leaked back into the model.
- The `stages` argument on `replan` is now described as the escape hatch it is,
  because the tool already says "usually leave empty and let the topics decide"
  and the spec did not mention it at all.
- §11's model-vs-code table said "Unchanged from v1" and listed no L6 row, in
  the one table whose subject is exactly this split. Added both halves.

### The rule this produced

`CLAUDE.md` now has a **The spec** section: a build that changes described
behaviour updates the spec in the same commit; a spec that was wrong rather
than stale gets said here; and the spec is not a historical record, because a
section describing something we did not build is worse than no section — it
will be believed. The abandoned intent belongs in this file, which is read as
history. §8a is the case that earned the rule.


## A mean dressed up as a maximum, and an exit code that was not ours

The liveness guard aborted a healthy L3 on the first run that used it. Three
mistakes, in the order they mattered.

### The threshold came from the wrong statistic

300s was justified as "4.1x the slowest inter-message gap ever measured", where
the measurement was 72.3s/turn on L3's single whole-trip call. That is a
**mean over nine turns**, not a maximum, and nothing had ever measured a gap.

The distribution is not flat. L3 ends by generating one `write_profile` payload
carrying every entry for the trip, which is a single message that takes as long
as it takes; the turns before it are quick. Measured on the next completed run:

    L3   598s total   longest gap 469s   66.4s/turn mean

One message is **78% of the stage**. The mean was 1.56x too small to describe
it, and 300s fired inside that generation at 416s, costing a run and producing
nothing — cost $0.00, because the result message never arrived.

L5 on the same run recorded a longest gap of **20s** against the same 300s. So
the threshold was not globally wrong; it was wrong for the one stage whose
shape is different, and a single global number could not express that.

`L3_IDLE_TIMEOUT_MS` is 900s, 1.9x the measured maximum. The rest stay at 300s.
`maxGapMs` is recorded on every successful run so these get tightened from the
distribution rather than from an average.

### The abort hid its own reason

The SDK throws its own `Operation aborted` from **inside** the `for await`,
which skips the `if (dog.wedged) throw dog.wedged` sitting after the loop. The
run reported `resume failed: Operation aborted` — true, and useless. Every
stage now catches and translates, so the error names the stage and the
threshold it hit.

### The exit code was never ours to read

The original mid-L2 failure was diagnosed partly on "it exited 0, which rules
out a memory kill". That reading was wrong. The command was piped to `tail`,
and a pipeline exits with the status of its **last** command:

    false | tail -1 ; echo $?   ->   0

The 0 was tail's. It said nothing about npm, and a SIGKILL would have looked
identical from outside. **The cause of that failure was never established**, and
`watchdog.ts` asserted it as fact until this was caught.

What survives is narrower and still enough to justify the guard: nothing here
or in the SDK calls `process.exit`, nothing in our code drops a promise, and a
pending promise holds no handle — so a hung iterator can let a run evaporate.
The guard does not depend on which happened. Both look like silence from here.

Measure with a redirect, not a pipe, when the exit code is part of the
evidence.

### What the completed run showed

Single-call L3, after the per-leg split was reverted, against the pre-split
baseline on the same state:

| | baseline | after revert |
|---|---|---|
| L3 | 651s / $3.51 / 9 turns | 598s / $3.25 / 9 turns |
| entries | 714 | 709 |

Within run-to-run variance, which is what a revert should look like. The guard
did not fire on this run, on any stage.


## Deploying the viewer, and the three things that keep the agent local

The web app splits cleanly in two. Serving a plan that already exists needs no
model, no credentials and no writes. Producing one needs all three, in the
server process. Everything below follows from that line.

### Where the time actually goes

Measured on the production build, locally. Both the France trip (824KB, 270
keys, 709 profile entries) and Mount Baker (267KB, 102 keys, 87 entries).

| | cold | warm (best of 20) |
|---|---|---|
| `/` home | 24ms | 19ms |
| `/trips/<id>` shell | 18ms | 5ms |
| `/api/trips/france` | 40ms | 12ms |
| `/api/trips/mount-baker` | 10ms | 6ms |

Attributed directly rather than inferred:

| | France | Mount Baker |
|---|---|---|
| `readFileSync` | 2.4ms | 0.8ms |
| `JSON.parse` | 1.9ms | 0.8ms |
| store open (both) | 4.0ms | 1.1ms |
| **`renderPlan`** | **0.4ms** | 0.1ms |
| full `readTrip` | 5.7ms | 1.6ms |

**Composing the plan is not a cost.** 0.4ms for 709 entries. Neither is the
disk. The trip page is a 6KB shell and the client fetches the API, so a warm
view is around 17ms end to end.

### `listTrips` is linear in total state bytes — fix it past about fifty trips

The home page opens a store for every trip, so it parses every state file on
every load, and it is `force-dynamic` so nothing caches:

     1 trip  (0.8 MB)     7ms
     5 trips (4.1 MB)    24ms
    10 trips (8.2 MB)    57ms
    20 trips (16.5 MB)  112ms

Clean linear, ~5ms per trip. At two trips this is irrelevant and it is not
worth fixing now. A second arrives around 200 trips on this laptop; a free host
is typically 2-4x slower on CPU and worse on cold disk, so call it 50-80 there.

When it matters, the fix is small and does not need a new store: the summary
needs only `name`, `status` and `has_plan`, so read the `META` and `RUN` keys
rather than hydrating every record — or write a small index on flush.

### Baking state into the image, and the one conflict

Nothing writes on a read-only deploy, so a mounted volume would buy durability
for writes that never happen. The state files are copied in at build time
instead. `STATE_DIR` resolves a relative path against the process working
directory, which is the container's WORKDIR, so `STATE_DIR=state` and
`COPY state ./state` agree with no further work.

**The conflict is `.gitignore`, not `STATE_DIR`.** `state/` is ignored, and
Docker reads `.dockerignore`, not `.gitignore` — so a local `docker build`
picks the plans up and bakes them in, which is what we want, while a
**Git-triggered build on a host does not**: the host clones the repository, and
the repository has no state. A deploy wired to a Git push ships an empty
viewer and nothing says so.

Two ways out, both deliberate: commit the specific trips that should ship (a
`!state/trip-x.json` negation, so shipping a plan is an explicit act), or
deploy from the working directory with `railway up` rather than from a push.
Neither is chosen here; the Dockerfile and `.dockerignore` both carry the note.

### The read path imports no SDK — proven, not asserted

It did until this was fixed. `src/web/jobs.ts` had a static
`import { runPipeline } from '../orchestrator.js'`, which reaches the stages
and the Agent SDK, so merely rendering a stored plan loaded the whole agent.
`runPipeline` appeared twice: once as a type (`run?: typeof runPipeline`) and
once as a value. The type import is erased; the value is now resolved with a
dynamic `import()` at the point a run actually starts.

The proof is physical rather than inspectional: move
`node_modules/@anthropic-ai/claude-agent-sdk` aside, load `readTrip` and
`listTrips`, and render both trips.

    SDK hidden
    read path loaded with the SDK absent
    listTrips: 3 trips
      trip-learn-french-and-ski: 6 legs, plan 18387 chars
      trip-mount-baker: 3 legs, plan 15814 chars

Before the lazy import, that fails at module load.

### Binding 0.0.0.0 needed a different guard

Locally the app bound loopback, and the README's reason was that anyone who can
reach it can start a run, and a run spends money. A container cannot bind
loopback and still be reachable, so the guard moved from the socket to the
routes that can spend: `READ_ONLY=1` makes `POST /api/trips` and
`POST /api/trips/:id/answer` return 403, and leaves every read path alone. Off
by default, so nothing local changes.

Verified against the production build with `READ_ONLY=1 STATE_DIR=state
PORT=3001`:

    GET  /api/trips                        200
    GET  /api/trips/trip-mount-baker       200, plan rendered
    POST /api/trips                        403
    POST /api/trips/trip-mount-baker/answer 403

### The three blockers for an agent that is not on this machine

Written down because they are a design change, not configuration, and each one
is invisible until it bites.

1. **The job runs in the request process.** `startRun` builds the store and the
   asker, puts them in a module-level `jobs` map, and fires `void run(...)`.
   There is no queue and no worker. A host that scales to zero, restarts, or
   runs more than one instance loses the run — and with the pipeline in the web
   process, a research fan-out competes with serving the page that is watching
   it.

2. **The pending question's resolver cannot be persisted.** The web `Asker`
   hands out a promise and keeps its `resolve` in memory. `postAnswer` finds it
   through the same `jobs` map. Nothing about that survives a process boundary,
   so a separate agent process has no way to receive an answer, and the page
   correctly reports `interrupted` rather than pretending. This is the hard one:
   it needs the question to become a durable record and the answer a message,
   which changes `Asker` from a function call into a protocol.

   **Mostly fixed since** — see "The answer path became a record" below. The
   answer is now a write to trip state and the asker polls for it, so an answer
   exists on disk before any stage reads it. What is left of this blocker is one
   line: `TripStore` reads its file once, at construction, so a poll in another
   process would never see the write.

3. **`openStore` prefers the live in-process store.** It returns
   `jobs.get(tripId)?.store` when one exists, and falls back to disk otherwise.
   That is correct today — one process, one store, and a second `TripStore` on
   the same trip would flush its own copy over the first. With the agent
   elsewhere, the viewer only ever sees disk, and disk only changes when the
   agent flushes. The page would poll stale JSON with nothing indicating it is
   behind.

The shape of the fix, if it is ever wanted: the run becomes a job with its own
lifecycle outside the request, questions become durable records rather than
in-memory promises, and the viewer reads a store it never shares. Until then
the honest configuration is the one built here — the agent runs where you are,
and deploying is how its output ships.

## The answer path became a record, and trips became unguessable

Both of these are groundwork for letting invited people submit their own trip.
Neither spends money and neither touches a stage, which is why they are first:
the access control, the spend ledger and the queue all assume them.

### An answer is now a write, not a resolve

What the web `Asker` used to do: hand the stage a promise, keep `resolve` in a
closure, and have `postAnswer` find it through the `jobs` map. The question was
already in trip state — that part was right, and it is what lets the page be
closed and reopened mid-run. The *answer* existed nowhere until the instant it
was consumed.

Now `recordAnswer` writes the answer to that question's own `QUESTION#*` record
and flushes, and the asker polls state until the record is settled. Three
things follow, and the third was unplanned:

1. An answer accepted a tick before the server stops is on disk, where it used
   to be lost with the closure.
2. `postAnswer` no longer calls into the asker, so it does not need to know how
   a run is waiting. That is what a worker outside the request would need.
3. **`askUser` already short-circuits on an existing `QUESTION#*` record**, so
   an answer written for a run that then died is picked up by the next run over
   the same trip rather than being asked again. Nothing was added for this; it
   fell out of using the existing record as the medium.

No new key type and no `classify()` change. `QUESTION#*` is human-authored, so
overwriting is already legal, and an answer is exactly the human-authored thing
that key is for.

**What is still single-process.** `TripStore` reads its file once, at
construction, so the poll sees a write made through the store the run is
holding — which is the store the route is required to use anyway (CLAUDE.md: a
watcher shares the run's store). A worker elsewhere would additionally need the
store to re-read. That is now the only piece missing, where it used to be the
whole mechanism.

**The timeout is deferrable-only, and that is not a compromise.** A question
the plan can proceed without defers itself after five minutes, so a visitor who
closes the tab does not hold a run open. A question it cannot proceed without
waits without a deadline: the value cannot be defaulted and a recorded question
is never re-asked, so a timeout there would either invent an answer or end a
run over something that was answerable up front. Which is what the next part is
for.

### The three elicitations moved to the submit form

`bag_capacity_grams`, `laundry_preference` and `rental_openness` have no other
source, `write_itinerary` refuses an itinerary without them, and `askUser`
forces `deferrable: false` on all three. On the web that meant a run opened and
then stopped on a question nobody could skip.

The form now collects them and `startRun` files them as answered `QUESTION#*`
records before the pipeline starts. CLAUDE.md's rule is that L1 must not
*default* them — not that a terminal has to collect them — so this is the same
elicitation through a different surface, enforced by exactly the same checks:
`askUser` finds the record and returns the answer, `write_itinerary` reads the
same three keys. **The mechanism was already there**; nothing was relaxed to
make room for it.

Two things came out of building it:

- A test that asked `bag-capacity` through the asker started failing, because
  the answer was already on file and the question never became pending. The
  failure was the feature working. The test asks `work-hours` now.
- `REQUIRED_ELICITATIONS` moved to `src/elicitations.ts`. It lived in
  `tools/handlers.ts`, and importing it into the web app would have pulled Zod
  and every schema onto the read path a stored plan is served from — not an
  Agent SDK reach, but the same mistake one size down. `handlers.ts` re-exports
  it, so the stages and tests find it where they always did.

`buildTask` now tells L1 which of the three are already answered and their
values. Only turns are at stake — `ask_user` would return "already answered"
either way — but that is three turns per visitor run.

### Trip ids carry random bytes, and the catalogue is a separate directory

`tripIdFrom` slugged the name, so `/trips/paris-trip` was something a stranger
could type. With no accounts the URL is the capability, so it now ends in four
random bytes. That also replaces the timestamp the unnamed case carried, which
existed so the same text pasted twice was two trips rather than a refusal.

`listTrips` read the whole state directory, so a visitor's trip would have been
on the home page the moment it started. `PUBLISHED_DIR` splits the two:

- unset — one directory, everything in it listed, in-flight runs included. A
  single-user install should show its own trips, and nothing changes.
- set — the catalogue is that directory alone. A visitor trip is in `STATE_DIR`
  and reachable only by its own URL. Runs only ever construct a store in
  `STATE_DIR`, so the published plans cannot be overwritten, re-run or renamed.

That makes isolation a property of the layout rather than a rule a caller has to
remember, which is the only kind worth having. `TripStore` also takes a
`readOnly` flag and published state is opened with it: no read path flushes, so
it guards against a future one rather than anything today — but "nothing writes
to the published plans" is the guarantee, and the store is where it can be made
true instead of asserted.

### The read path still has no SDK on it, re-proven

Adding an import to `jobs.ts` is how that regressed the first time, so it was
checked rather than reasoned about. `scripts/read-path-check.ts` imports what
the viewer imports and does what the viewer does; run it with the SDK moved
aside and an import either resolves or it does not:

    mv node_modules/@anthropic-ai/claude-agent-sdk{,.hidden}
    npx tsx scripts/read-path-check.ts

    read path loaded; listTrips: 3 trip(s)
      banff-ski-trip: 3 legs, plan 16903 chars
      trip-learn-french-and-ski: 6 legs, plan 18387 chars
      trip-mount-baker: 3 legs, plan 15814 chars

It is a script rather than a hand-run snippet because the read path grows one
innocuous-looking import at a time, and an ad-hoc check cannot be repeated. The
first draft of it tried to *inspect* the loaded module graph and silently always
returned "clean" — a check that reads as authoritative and is not, which is the
thing `src/tools/registry.ts` was deleted for.

### What this did not yet do

No access control, no spend cap, no queue — the next step, and where the money
is.

## Invited visitors: codes, one slot, parking, and a cap that is actually hard

### The worst case was $65, and that broke the design I had proposed

The plan was to reserve each run's worst case against a $60 cap and settle from
telemetry. The worst case was quoted as $25–30, from L1 $4 + L2 $18 + L3 $6 +
L5 $4. That left out L6, which re-runs L3 and L5 up to `MAX_PASSES = 3` times:
$3 + 3 × $10. The real ceiling is about **$65**, more than the whole cap, so a
strict reservation would have let **zero** runs start.

Two ways out, and only one of them keeps the cap meaningful:

- Reserve an estimate and accept bounded overshoot. The bound is $65 per run, so
  a $60 cap could end at $125. That is not a cap.
- Give the run an envelope and reserve exactly that.

So `RunOptions.budgetUsd` is a per-run envelope, checked between stages and
handed to each stage as `min(stage ceiling, what is left)`. The reservation is
the envelope, which makes it exact rather than conservative. The cost is that a
run reaching its envelope stops early; the cost of not having one is that the
cap is advisory.

**What $60 buys, stated so it is not a surprise:** at `RUN_BUDGET_USD=20`, three
runs can be reserved from an empty ledger. Real runs settle under the envelope,
so the fourth and fifth often fit as well — `npm run codes -- list` prints the
remaining figure and how many runs it covers.

This is also why `StageLimits` exists rather than a module-level budget. A
spend boundary read from ambient state is a second source of truth, which is
what `src/tools/registry.ts` was deleted for. If a stage can spend, its caller
hands it the limit.

### Parking, and the thing it rests on

A visitor who closes the tab on a question used to hold the only run slot until
the server stopped. Now a run idle past ten minutes gives the slot back and the
reservation with it, and keeps everything else: state on disk, question still
pending, URL still working. Answering re-queues the trip.

It **restarts from disk rather than continuing**, and that only works because of
the property the previous commit turned up: `askUser` short-circuits on a
`QUESTION#*` record that is already settled. The restarted run reaches the same
question, finds it answered, and carries on. Nothing re-asks and nothing had to
survive in memory.

That was noticed as a side effect last time. It is now load-bearing, so it is
tested on its own — no runner, no queue, just a store with an answered question
and an `askUser` call that never reaches the asker.

**A park settles as well as releasing.** Both halves matter and they fail in
opposite directions: keeping the envelope lets one closed tab hold a third of
the cap forever, and releasing without settling hands the same dollars out
twice. The partial spend comes from `TELEMETRY#*`, which is the only durable
record of it — the recorder writes on the failure path, so an aborted run has
already recorded what it cost by the time the park reads it.

Two clocks, and the wall clock wins. Ten minutes idle parks; sixty minutes from
first start abandons, whatever the run is doing. A backstop that defers to the
gentler rule is not a backstop, so the wall clock is checked first.

### Three defects found while building it

1. **The asker's poll loop outlived the run.** Aborting a stage mid-question
   makes the stage throw out of its `for await`, but the tool handler is still
   awaiting the asker's promise — so the poll would have gone on forever, on a
   timer, reading a store for a run that no longer existed. Parking aborts a run
   *precisely while it is waiting there*, so this was not a corner case; it was
   the common one. The asker takes the signal now.

2. **`startRun` refused its own queued trip.** The duplicate guard was
   `existsSync(state/<id>.json)`, and a queued trip has a RUN record on disk
   before it ever starts — so every gated run was refused and nothing ran. The
   guard is the itinerary now, which is what it was always protecting: META, LEG
   and DAY are write-once.

3. **Resume was inferred from the itinerary and was wrong for L1.** A run parked
   during L1 has no META, so it looked like a first attempt. The runner already
   knows better: a queue entry with `started_at` has been tried before. The
   itinerary says what state exists; the queue says whether this is a retry, and
   those are different questions.

### Codes: claimed at submit, consumed at start

Only a SHA-256 is stored; the plaintext is printed once by `npm run codes --
mint` and never written down. A leaked volume yields no working codes.

The two-step is what makes a restart survivable. A code is **claimed** when a
trip is submitted, so two queued runs cannot share one, and **consumed** when a
run actually starts. A queued run the container killed leaves its code unburned
and `reconcileOnBoot` releases the claim — the visitor did not cause the restart
and should not lose their one go to it. A run that was *running* keeps its code
burned, because it ran.

### One instance, asserted rather than assumed

The slot, the codes and the ledger are variables in one process behind a JSON
file. Two replicas would each believe they held all three. There is no way to
make that safe here, so a second instance refuses to serve:

    SECOND REPLICA -> 503
    Another instance (pid 5452, started ...) was alive ... Scale this service
    to one replica. If this is a restart and the old instance is definitely
    gone, set CONTROL_TAKEOVER=1 once.

Freshness is the only evidence available — there is no way to ask another
container whether it is alive — so a heartbeat newer than 90s is taken as live.
A restart inside that window looks like a second instance, which is why the
refusal names the override instead of leaving someone to guess.

### Where each limit is enforced, since that was the question

| | Where | Why there |
|---|---|---|
| Trip too big, obvious | On the text, at submit | Costs nothing to refuse "6 months" |
| Trip too big, real | After L1, before L2 | Legs are not known before L1; L2 is where the money is |
| Budget, fast refusal | At submit | Queueing behind a spent budget is worse than being told |
| Budget, authoritative | Immediately before the run starts | The ledger moves while a run is queued |
| Budget, per stage | `min(stage ceiling, envelope left)` | Bounds the overshoot to one stage |
| Code | Claimed at submit, consumed at start | A restart must not burn a code that never ran |

Verified against a running server: no code → 403, unknown code → 403, "6
months" → 400 before anything was paid for, missing elicitation → 400 naming
the two questions. After all four, `codes list` showed both codes unused and
`$0.00` spent — nothing was claimed by a run that never happened.

### What this still does not do

A run does not survive the process: the pipeline runs inside the web server, so
a restart parks everything in flight rather than continuing it. That is now a
choice rather than a limitation — there is no mid-stage checkpoint, so resuming
a run halfway through L2 would pay for it twice — but it is the remaining half
of blocker 1 above.

## The first real park, and the three things it found

One live run, parked deliberately with `PARK_AFTER_MS=60000`. It cost about
ninety seconds and found three defects that 15 passing tests had not.

The report was that a dev-server recompile had killed a run after L1 and the
ledger showed `$0.00` settled. The state said otherwise, and the difference
mattered:

- The run was **parked by the test**, not killed. The telemetry record says so:
  `failed: "L1: the run was stopped — No answer for 1 minutes"`.
- The three QUESTION records were the **form's elicitations**
  (`written_by: web-form`), not evidence of an L1 conversation.
- A telemetry record **was** written, and the settle path **did** read it. It
  said `cost_usd: 0`.

So neither of the two hypotheses was right, and the truth was worse than both.

### 1. An aborted stage reports $0, so every park settled nothing

Cost reaches us only on the SDK's `result` message. An aborted `query()` never
emits one — the stream throws instead — so `costUsd` stays at its initial `0`
and the stage records `cost_usd: 0, turns: 0, model: false` for a call that
demonstrably happened: L1 had already asked `trip.start_date`, with a finding
and four options, which is not something that comes free.

That is not a hard-kill problem. **It is every park, every abandonment and
every shutdown** — the normal paths, not the exceptional one.

Three ways out, and only one of them is honest:

- Settle zero. What we had. Enough interruptions and the cap counts nothing.
- Settle a guess. Launders an invention into a measurement, in the ledger that
  exists precisely so nobody has to guess.
- Settle what was observed, and keep what was not as **a ceiling**.

The third. `StageLimits.onSpend` reports each completed unit's cost the moment
its result message lands — **per research call** in L2, per call elsewhere —
and the runner writes it straight into the ledger, shrinking the reservation to
match so the envelope is counted once rather than twice. What an interrupted
call spent is recorded as `unmeasured_usd`: the unit's budget ceiling, which the
SDK enforces, so it is a true upper bound rather than an estimate.

The granularity is the point. Reporting per stage would leave L2's whole $18 at
risk; per call leaves $2. `codes -- list` shows measured and unmeasured apart,
and `codes -- settle <tripId> <usd>` records the real figure once somebody looks
it up, because a bound known to be wrong should not go on holding budget.

### 2. A park was being classified as a failure

`controller.abort(new RunStopped('parked', ...))`, and the stage catches it and
rethrows `stoppedBy(limits, 'L1')` so the message names the stage. `stoppedBy`
flattened the reason to its text. The runner then asked
`outcome.error instanceof RunStopped` — and the answer was no.

The effect was not a worse message. The queue entry was **deleted** instead of
parked, the RUN record was left at `awaiting_answer`, and the trip became
unreachable: answering needs a parked run, resuming needs a queue entry, and it
had neither. The visitor had spent their code on a trip nothing could revive.

`StageAborted` carries `cause` now and `stopReasonOf` walks the chain.

### 3. The tests could not have caught either, and that was the real defect

The fake pipeline's asker threw `signal.reason` straight through, so the runner
found its own `RunStopped` at the top of the error every time. The harness
modelled the *shape of a successful abort* and so tested nothing about aborts.

Fixed by giving the fake an `askLikeAStage` helper that wraps the way a stage
wraps. Verified rather than assumed: reverting `stopReasonOf` to the
`instanceof` check now fails three tests, where before it failed none.

    × parks an unanswered run, releases the slot and the reservation
    × resumes from stored state when the answer arrives, and does not re-ask
    × stays parked and says so when the budget is spent

### Boot reconciliation now settles, and revives orphans

It used to zero every reservation and settle nothing, which is the undercount
again by a second route — and on a host a redeploy *is* that event, deliberately
and often. It now takes the larger of the ledger and what the trip's telemetry
records say, and releases only the reservation.

It also picks up **orphans**: a trip whose RUN record claims a run is in
progress but which no queue entry covers. Those should not exist; defect 2 made
them. Rather than leave the damage, boot re-files them as parked against the
code that claimed them, which is what made the stranded Lisbon run answerable
again:

    revived: ["ten-days-in-lisbon-and-porto-in-march-20-14d43b26"]
    status: parked
    pending: trip.start_date

Its `$0.00` stands until the real figure is looked up — the spend reporting
that would have caught it did not exist when it ran.

### 4. The copy that sent us down the wrong path

The parked run's page said **"The server stopped while this run was in
progress"**. It had not. That sentence is why the first hypothesis was a dev
server recompile, and it cost twenty minutes before the state file settled it.

It was a symptom of defect 2 — the misclassified park fell through to
`interrupted`, and `interrupted`'s copy asserted a cause it did not know. But
fixing the classification did not fix the copy, because the same lie was still
reachable by two more routes: `finish()` wrote a terminal status **only on the
parked branch**, so an abandoned or failed run stayed at `running` with nothing
behind it, read as `interrupted`, and got the same sentence.

Three changes:

- **Every ending writes a terminal status.** `abandoned` is its own state, not
  `failed`: nothing went wrong, it ran out of time, and telling someone their
  run broke sends them looking for a bug that is not there.
- **`interrupted` claims only what it knows** — that nothing is working on the
  trip right now. A stopped server is one cause of that and was never the only
  one; asserting it was is precisely what made the line false.
- **The copy moved into one table**, `app/status.ts`. It was written inline in
  separate branches, and nobody had ever read it as a set. That is the only way
  the contradiction was going to be visible.

`tests/status-copy.test.ts` holds each line to one rule: **true of this state
and of no other**. It asserts every state is labelled, no two labels match, no
two sentences match, parked and abandoned are never called failures, and
`npm run resume` — an instruction only the machine's owner can follow — never
reaches a visitor.

Two smaller lies came out of reading them together. A re-queued run keeps the
stage it had reached, and the stage list called that stage "stopped here" when
it was about to continue; it says "waiting its turn" now. And a parked run was
marked `stopped` in the progress list while its question was still open and
answerable — it is `waiting`.

Checked by rendering: one trip per state, served and read back.

    state-parked-idle      paused              question shown
    state-parked-shutdown  paused              question shown
    state-abandoned        stopped — out of time
    state-failed           failed              Reason: L3 ended with subtype ...
    state-interrupted      not running
    state-queued           waiting its turn

## Next

Build order from BUILD.md, unchanged: L4 real next (longest laundry-free run
first, with the unit test), then L3, then L5, then L2.

`npm test` still finds no test files. The handler checks were verified by hand;
they should become real tests alongside the laundry-run calculation.

## The L6 three-way mismatch, and what it was hiding

Three places said three different things about which stages a re-plan re-runs:

| | Said |
|---|---|
| `EFFECT_STAGES` | L3, L4, L5 |
| `makeReplanRunner` | L3 and L4; everything else "NOT re-run" |
| `CLAUDE.md` | L3, L4 and L5 |

Against that, RUN-NOTES reported a live run that had "re-run L4 and L5 only".
Either L5 ran by some path or the report was wrong.

### The report was wrong, and the mechanism is worth keeping

`makeReplanRunner` has never run L5 — not in its first commit, not since. The
line came from `resume.ts`:

    console.log(`  re-ran ${p.stages.join(', ')} -- ${p.reasoning}`);

and `p.stages` was `plan.stages`, the set the invalidation table *named*. The
pass recorded what was planned and printed it under the word "re-ran", and no
code anywhere compared the planned set with the executed one. A pass that ran
L4 alone reported two stages, that sentence went into these notes, and it stood
until someone asked which path L5 had run by.

`L6Pass` now carries `ran` beside `stages`, the runner returns it, and
`resume.ts` prints `re-ran L4 (of L4, L5 reached)`.

### The misdirected message was narrower and worse than it looked

The not-re-run explanation said research is append-only and that re-running it
is `npm run resume`. True of L2 — and **L2 cannot appear there**. `ReplanStage`
is `'L3' | 'L4' | 'L5'`, L3 and L4 always run when named, so the only stage
that message could ever reach was **L5**, the one stage it was false about.

It is not a log line. It is a tool result the model reads and acts on, and it
told the model that L5 had been skipped because of a property of research.
TypeScript found this, not inspection: removing the L2 branch produced "this
comparison appears to be unintentional... no overlap".

### Does L5 belong in the replannable set?

The question is not documentation. If L5 never re-runs, the plan the traveller
is shown is the one L5 composed *before* the correction — so a laundry
confirmation that took underwear from 15 to 9 would still print 15.

That was true of the terminal and not of the web, which is why nobody caught
it: `readTrip` calls `renderPlan` on every poll, so the browser always showed
current numbers, while `runPipeline` returned `l5.output.report`, a string
captured before L6 ran.

**Re-running the conversation is the wrong fix.** L6 is invoked *with* L5's
answers. An L5 re-entered from inside the loop would produce answers the
current pass has no way to receive — the traveller says something and nothing
happens, which is exactly the inert-decision failure `resolves` exists to
prevent — and its question budget would reset on every pass, up to three.

So **L5 stays in the set and means the presentation, not the conversation.** The
runner recomposes the plan with `renderPlan`, which is deterministic and free,
and hands it back; the orchestrator reports that rather than L5's copy. L5's
narrative is prose about the superseded plan, so it is labelled rather than
regenerated:

    (Written before your answers were applied. The plan above has been
    recomputed since.)

What breaks either way, stated plainly:

- **L5 out of the set.** The three sources agree, the runner is simple, and the
  terminal keeps printing superseded numbers. The bug stays and the docs stop
  pointing at it.
- **L5 in, meaning conversation.** The traveller gets a fresh conversation about
  the corrected plan — and answers given in it are silently dropped, costing
  ~$0.50 a pass to produce them.
- **L5 in, meaning recomposition.** What is built. The reach table is honest,
  the plan is current, nothing is dropped, and it costs nothing. The limit is
  that the *summary* is still L5's and is now labelled rather than rewritten —
  rewriting it needs a model call and a pass that can receive its answers, which
  is a larger change than this one.

### `ran` had to be measured, not written down beside the code

The first fix recorded `ran` correctly — each `ran.push` sat after its await,
so the value was real. It was still the same mistake one level down: three
`if (stages.includes(...))` blocks, each followed by its own push, is a second
hand-maintained correspondence. Add a stage, forget the push, and the report
is wrong again in exactly the original way.

And a stage that threw took the whole pass with it, so `ran` was never reported
at all — which meant the obvious test could not even be written.

The runner is a table now: `Record<ReplanStage, Handler>`, iterated over
`STAGES` in dependency order, with **one** site that appends to `ran` and it is
after the handler returns. Adding a stage to `STAGES` is a compile error until
it has a handler, so the table cannot fall behind the set.

A failing stage is caught, recorded, and its dependents skipped rather than run
against stale inputs. That last part surfaced something worth knowing:
`applyInvalidation` drops keys **before** the runner is called, so a stage that
fails leaves trip state missing what it was going to regenerate. The model is
told so explicitly — silence there means it believes a plan exists that does
not.

Checked by breaking it: making the handler swallow its failure and push anyway
fails four tests.

    × leaves a stage that threw out of ran, and does not take the pass down
    × tells the model what state is missing, since the keys were already dropped
    × does not run what depended on the stage that failed
    × still records the stages that did run alongside the one that did not

The throwing stage is a real one, not an injected seam: L4 reads the itinerary
out of trip state, so a store with a profile and no legs fails the way a
half-invalidated trip actually would.
