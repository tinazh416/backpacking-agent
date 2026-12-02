# Solo Travel Agent — v1.1 Specification

**Working title.** The brand name is undecided; the package, the repository and every identifier keep the name they have. Renaming happens once, later, and not in prose first.

**Supersedes `spec-v1.md`.** Same architecture, same rules, same model-vs-code split. What changed is everything trip-shaped: vocabularies, the data model, the acceptance fixture.

**Scope unchanged.** Forward flow only. Everything requiring trip history still lives in `spec-v2.md`.

**Why this revision exists.** v1's vocabularies were drawn from five logged trips. Running a sixth — six weeks in France, study and remote work and learning to ski — surfaced four gaps in the data model, one of which produces a *wrong* answer rather than a missing one. This document folds that trip in and re-derives every vocabulary against all six.

---

## 1. Problem

**Solo Travel Agent plans and monitors the logistics of a trip you have already decided on.**

That is narrower than it sounds, and the narrowness is the point. The destination, the dates and the purpose are inputs. What the agent does is work out what the trip actually demands of you — and keep working it out as the trip changes under you.

**Packing is the first capability, not the definition.** It is first because it is the one that has to be right before departure, and because it exercises everything the rest will need: research with a confidence and an as-of, a vocabulary shared between what a day needs and what you own, arithmetic that is arithmetic rather than judgment, and a loop that re-plans when an answer invalidates something upstream. A capability added later inherits all of it.

The packing problem itself: it is a forecasting problem under a hard capacity constraint, and nobody treats it as one. You pack a single bag for weeks or months across multiple climates, guess at quantities, and find out you were wrong once you are there. Planning a multi-country trip means researching climates, laundry availability, what is cheap to buy locally and what is hard to find — then guessing. Nothing connects what the trip demands to what you already own.

Existing packing lists are static templates keyed to trip length. They do not know your wardrobe, your route, or your context.

## 2. What kind of trip

Living out of one bag for weeks or months — actually living somewhere, not visiting. Meeting people, learning the language, studying or working. Hiking or skiing is sometimes part of it, but it is not the point.

This reading changes the requirements:

- **Duration decouples quantity from trip length.** Three months doesn't need three months of clothing. It needs enough to reach the next laundry.
- **A base usually exists.** Study, work, or a long stay means somewhere to leave things. Some trips have one hub; some have a sequence of them.
- **Social and professional contexts create requirements.** Classes, language exchanges, business settings, a family Christmas — each carries a dress norm. Something presentable is a requirement, not a luxury.
- **Daily load differs from trip load.** A study leg carries a laptop every day; a tourist leg doesn't. An item can be carried for the whole trip and used on a third of it.
- **Climate varies within one trip.** Multi-country stays cross climate bands under a single capacity ceiling.
- **Remote work is a first-class input, not a note.** *(new in v1.1)* A timezone offset determines which hours are free, which determines whether evenings exist at all. It creates hard accommodation requirements — a desk, call-grade connectivity, power for an eight-hour block — and a distinct dress requirement that a full presentable outfit does not satisfy more cheaply.
- **Some legs supply equipment.** *(new in v1.1)* An all-inclusive sports centre, a guided outfitter, or a rental package issues gear on arrival and reclaims it on departure. Unrecorded, this is the single largest source of false requirements in the system.

**The vocabularies describe these trips and no others.** `activity_type`, `climate_band` and `pattern` are credible because every value came from a real leg of a real trip. Widening them to address a market we might serve would cost exactly the property that makes them worth having. No surf values until there is a surf trip.

## 3. Users

**Primary:** solo travellers, roughly 25 to 45, professionals travelling internationally around work. Long stays, one bag, and a purpose beyond sightseeing — a posting, a course, a remote-work stretch, a sport they are learning. They are not optimising a holiday; they are running their life somewhere else for a while, and the bag is the constraint.

**Secondary:** the same traveller on a leg where the constraint tightens sharply — a self-supported hiking leg, or an instructed sports week — nested inside a longer trip.

**Not a user in v1:** short single-destination trips, checked-luggage travel where capacity isn't binding, and first-time travellers with no inventory to net against.

## 4. Goals and success measures

| Goal | Success measure |
|---|---|
| Surface gaps before departure | Gaps identified pre-trip vs. discovered mid-trip and bought at a markup |
| Right-size quantities | Washable item counts derive from laundry cycle, not trip length |
| Correct sourcing decisions | Hard-to-replace items flagged buy-before; easily available flagged buy-en-route |
| Avoid false requirements | Capabilities supplied on-site never appear as gaps |

Baselines for weight-carried measures are pending — they require one logged trip. Recorded as outstanding rather than estimated.

## 5. User flow

**Inputs**
1. Trip description — countries, dates, duration, legs, accommodation, planned activities, work commitments.
2. Wardrobe inventory — what's owned, with weights where known.

**Processing**
3. Research the route: climate by country and month, laundry availability, what's cheap or hard to buy locally, dress norms, plug standards, entry requirements.
4. Derive requirements per leg, net of anything supplied on-site.
5. Reconcile requirements against inventory — covered, missing, or inadequate.
6. Inquire where research is ambiguous or intent is unclear.

**Outputs**
7. Packing list with quantities, sized to replenishment cycle rather than trip length.
8. Gap list split into buy before, buy en route, rent, substitute, accept risk, with reasoning.

## 6. Domain mapping

The closest single analogue is **configure-to-order**. Every trip is a different configuration drawn from the same item master, assembled against a hard constraint, with a delivery date that cannot move. The packing list is the BOM for that configuration.

### Planning

| What the system does | Supply chain function | Plain terms |
|---|---|---|
| Reads trip route and duration | Demand signal | The trip creates the need |
| Researches destination requirements | Demand sensing | Establishing real demand rather than assuming |
| Produces a packing list for a trip | BOM for a configuration | The parts list for this specific build |
| Different list per trip from one wardrobe | Configure-to-order | Same item master, different configuration each time |
| Legs with different requirements | Multi-level BOM | Sub-assemblies within the build |
| Subtracts owned from required | Net requirements calculation (MRP) | Need minus have equals gap |
| Subtracts supplied-on-site from required | Consignment / vendor-supplied material | Don't order what the supplier brings |
| Ranks items A / B / C | ABC classification | Prioritised by consequence of shortfall |
| Departure date is fixed | Commit date | The date that cannot move |

### Procurement

| What the system does | Supply chain function | Plain terms |
|---|---|---|
| Buy before vs. buy en route | Sourcing strategy | Where and when to acquire |
| Buy-before items must arrive pre-departure | Commit date and lead time | Order by this date or ship short |
| Buy en route at point of need | Hold no stock you can acquire on demand | Don't carry what you can get there |
| Flags items hard to find abroad | Single-source risk / long lead time | Commit early or go without |
| Rent over buy for single-use gear | Make-vs-buy | Own it or rent it |
| Identifies the cheapest sourcing window on route | Buying-window / price-break timing | One leg is materially cheaper than the rest |
| Substitute or accept-risk options | Alternate sourcing / risk acceptance | Not every gap gets filled |
| Flags a guide service as an option | Buy the service, not the goods | Outsourcing the capability |

### Inventory management

| What the system does | Supply chain function | Plain terms |
|---|---|---|
| Wardrobe file as the item master | Item master / on-hand inventory | What you have and what it weighs |
| Never cuts contingency items | Safety stock policy | Buffer held against what might not happen |
| Sizes contingency to researched conditions | Safety stock sizing | More buffer where the risk is higher |
| Distinguishes contingency non-use from excess | Safety stock exclusion | An unused rain shell is not excess |
| Ranks items A / B / C | Inventory segmentation | Stocking policy differs by tier |
| Flags requirements derived from defaults | Master data quality | Marks what it guessed rather than knew |
| Tracks owned vs. missing | Stock position | On-hand vs. required |

**Safety stock exclusion is the rule most likely to be got wrong.** Treating unused buffer as excess optimises away exactly the protection you were holding. The contingency carve-out in §10 exists to prevent it.

### Logistics

| What the system does | Supply chain function | Plain terms |
|---|---|---|
| Bag weight ceiling | Capacity constraint | A hard limit |
| Base with side trips | Multi-echelon distribution | Central stock, forward positions |
| Sequential bases with no hub | Serial single-echelon | Everything moves with you, one stop at a time |
| Distinguishes carried from used-daily | Cycle stock vs. dead-weight carry | Carried 42 days, used 15 |
| Never cuts contingency items | Safety stock policy | Buffer against what might not happen |

Capacity is respected in v1 but not optimised against — that sits in v2.

## 7. Architecture

Six stages: five in the pipeline, one looping around them. The pipeline is unchanged from v1; L6 is new in v1.1 and additive, and no existing stage changes because of it. Not six subagents — three of them are cheaper and more reliable as plain code or conversation.

| Layer | What it does | Mechanism | Why |
|---|---|---|---|
| **L1** | Plain-text trip description → legs and days | Single constrained call with a JSON schema, in the main agent | Extraction, not research. Laundry and rental preferences are an elicitation turn, not a subagent |
| **L2.0** | Research attire requirements per day | Parallel `query()`, one per leg | Web-heavy, parallel, pollutes context |
| **L2.1** | Research logistics — laundry, bag storage, rental, specialist gear, what each leg supplies | Parallel `query()`, parallel with 2.0 | Different tool set and sources |
| **L3** | Generate a day-by-day attire profile from research alone | Main agent synthesis, strict output schema | Needs both 2.0 and 2.1 in one context |
| **L4** | Map the user's actual wardrobe onto the profile | Deterministic code | A constraint-satisfaction join over a gear table. Model only for leftovers |
| **L5** | Iterate with the user on gaps, cost, and concerns | Main agent conversation | Not an agent at all |
| **L6** | Decide what a correction invalidated and re-run the stages it reaches | **A loop around the pipeline, not a step inside it.** Model names the topics; code computes the reach | Which subset of state a correction makes stale is not knowable in advance. **See §8a** — the distinction between a loop and a step is load-bearing and the detail is there |

The first five run in order, once. L6 runs after them and may send earlier stages round again against the corrected picture — which is why it is the last row rather than a sixth step, and why §8a is a section of its own rather than a paragraph here. **Which** stages it reaches is §8a's subject and is not summarised here, because the summary is the part that would go stale.

### Fan out at leg level, not day level

One research call per leg, returning a **day-indexed array**. Per-day subagents multiply cost five to seven times for no gain, and weather sources are regional anyway. The leg is the parallelisation unit; the day is the output unit.

This preserves day resolution where it matters — a valley class day and a 2,300m treeless piste day in the same week need different answers.

### State is more important than the agents

Persist trip state after each layer. Without it, every L5 question — "what if I skip the rental?" — re-runs L2 research. With it, iteration costs cents.

**A model call only returns its final message to the caller.** Have it write structured output through a tool and return a pointer, or the detail is lost.

**This is why L2 is parallel `query()` rather than subagents.** A `query()` with scoped MCP tools writes findings into the store directly, so nothing has to be serialised out and pointed at. It also gives per-leg retry, a per-leg budget, and a call count known before the run.

### Research regime

Every research record carries three fields:

| Field | Why L3 needs it |
|---|---|
| `source`: climatology \| forecast | Changes how much margin the profile carries |
| `as_of` date | Tells L5 when the plan is stale |
| `confidence` per day | Drives how many optional layers to recommend |

A climatology-based profile recommends wider optionality. A five-day forecast can commit. Same code path, different output posture.

**Refresh path:** near departure, re-run L2 only against existing trip state. L3–L5 recompute off fresh research without re-parsing or re-asking anything.

**Warehouse findings.** Research has one writer besides L2: `npm run data:snow` appends `conditions:snow` findings for each ski leg, computed from the snow warehouse with no model call. It is a refresh like the one above, not a stage, and it goes through the same `write_research` checks. Its findings carry `source: climatology` (multi-season and reference-year data; the vocabulary stays closed), the dataset and file hash in `provenance` and in a `[dataset: …]` tag at the start of the text, `written_by: data:snow-exposure`, and `conflicts_with` naming web research that disagrees on the elevation band. An estimate from snow cover is confidence 0.3; missing data produces no finding. `npm run snow:replan` then re-runs L3–L5 through L6's invalidation and runner with the topic already named, so only L3 costs anything.

### What L1 must capture

For per-day variance to be researchable, each day needs **activity type, elevation band, and exposure**. Each leg needs **what it supplies and whether the laptop travels that day**. Without these, L2.0 smears each leg into an average and L3 generates requirements for equipment the leg already provides.

## 8. Agent capabilities

The agency lives in three places.

**Inside L2.** Each research call decides what to query, how to follow up on a surprising finding, and when it has enough.

**Inside L5.** Iteration with the user is genuinely open-ended.

**Inside L6.** The re-plan loop decides what a user's correction invalidated and which stages therefore have to run again. New in v1.1, specified below. It is additive: no existing stage changes.

**L1, L3, and L4 are deterministic by design.** Extraction, synthesis against a schema, and a constraint-satisfaction join are all things code does more reliably than a model. Being able to say which parts of the system aren't agentic, and why, is a stronger position than claiming everything is.

**Observe** — L2 retrieves one research slice at a time; L5 receives user answers; **L6 reads current state to determine what the answer touched.**
**Orient** — L2 classifies findings by confidence and regime; L3 weighs them against criticality tiers; **L6 classifies a user response against the dependency graph.**
**Inquire** — L1 elicits laundry, rental, and work preferences; L5 asks about ambiguous gaps. Rationed, one at a time.
**Resolve** — L5 closes an open question with a decision and reasoning; **L6 records it as a `DECISION#*` that survives every subsequent re-plan.** This is what makes resolution durable rather than a single turn.
**Optimize** — L3 and L4 produce the best profile available under the capacity ceiling; **L6 re-runs them against the corrected picture**, so optimisation happens on current facts rather than only on the first pass. Full constrained optimisation deferred to v2.
**Act** — writes findings, profile, gaps, and **invalidation decisions** to trip state.

**Stop conditions:** research complete per leg, question budget spent, or profile satisfies the capacity constraint. Once L6 is running these are the pipeline's stop conditions, not the system's — the loop has its own, below.

### Parallelism

L2.0 and L2.1 run in parallel, and each fans out across legs simultaneously. Within a call, independent queries go in one batch.

**Rule:** if two calls don't depend on each other's results, issue them together.

**Must stay sequential:** L3 waits for both L2 branches. A follow-up prompted by a surprising finding can't be batched with the query that surprised it. `ask_user` is always one at a time.

**Partial failure:** proceed with what returned, log what didn't.

**Spawn control:** subagent depth 0 (L5 excepted), plus a concurrency limit and a budget cap.

## 8a. L6 — the re-plan loop

The five stages produce a plan. L6 is what makes the system respond to the plan being wrong.

After L5 surfaces gaps and the user reacts, their answer may invalidate work upstream. "Actually I'm skipping the Tignes week." "The Chamonix place has a washer after all." "I'd rather rent the shell than buy it." Each of these makes some subset of existing state stale — and *which* subset is not knowable in advance, because it depends on what the user said.

L6 is a loop. Each pass:

1. **Observe** — read the user's response and the current trip state.
2. **Orient** — name what changed, as topics and decision targets. "The Chamonix place has a washer" is `logistics:laundry`; "I'm skipping Tignes" alters the itinerary and is a new trip, not a re-plan. Reading an arbitrary sentence and saying which topics it touches is the judgment.
3. **Decide** — code maps those topics to the stages they reach, through the table below, and adds everything downstream. Re-running everything is always correct and always wasteful; what makes the saving safe is that the reach of a topic is fixed and checkable rather than re-argued each pass.
4. **Act** — invalidate the affected regenerable keys, re-run those stages, write new state.
5. **Repeat** — until the user has no further changes, or the plan satisfies the capacity constraint.

**The model owns step 2, not step 3.** No table maps user responses to topics: the mapping from an arbitrary statement to a position in the dependency graph is not enumerable, which is exactly the condition where a model earns its place. The mapping from a *topic* to the stages it reaches is enumerable, so it is code — `TOPIC_EFFECTS` and `EFFECT_STAGES` in `src/l6/invalidate.ts`, with an unclassified topic reaching everything.

Same test as L2, pointed at the right step: you should not be able to predict which topics a given correction will name, and you should absolutely be able to predict which stages a named topic will reach. If the second one is unpredictable, the reach has leaked back into the model.

### What a change reaches

L6 names **what changed**, not which stages to run. Which stages a change reaches is a property of the finding, not of the branch that produced it — because one branch produces changes with different blast radii.

| Effect | Reaches | Example topic |
|---|---|---|
| `demand` — what a day requires changed | L3, L4, L5 | `conditions:*`, `logistics:accommodation` |
| `netting` — what a leg supplies changed | L3, L4, L5 | `logistics:inclusions` |
| `quantities` — how many, never whether | L4, L5 | `logistics:laundry` |
| `sourcing` — where or whether to buy | L4, L5 | `logistics:rental`, `logistics:retail` |

**L2.1 is the reason this exists.** Treating a research branch as one thing made a confirmed washing machine force the whole profile to regenerate. Laundry changes how many of a garment to carry and never whether the day calls for it; supplied equipment changes what the profile must subtract, so it does reach L3. Same branch, different reach — and the first real L6 pass reasoned that out correctly, then had the coarse rule override it and churn 862 profile entries into 599 for $3.17.

An unrecognised topic reaches everything. A change nobody classified is not a change nobody has to act on.

**L2.0 and L2.1 are not re-runnable from a re-plan.** Research is append-only, so re-running it means appending under a new `as_of` — a refresh, which is the `resume` entrypoint, not something a correction does silently. L6 says a topic changed; it does not go and re-research it.

### Invalidation rules the model must respect

These are constraints on the decision, not a substitute for it. They restate §9's key lifecycle from the loop's side:

- `META`, `LEG#*`, `LEG#*#DAY#*` are write-once. A change that alters the itinerary itself is a new trip, not a re-plan — say so rather than mutating them.
- `DECISION#*` survives invalidation and replays into L4. A user who chose `rent` for a shell keeps that choice through any number of re-plans until they change it.

  **Replaying requires a machine-readable half.** Prose records what was decided for a person; `resolves` is what L4 can act on, and a decision without it is inert — the traveller watches it be acknowledged and the numbers stay as they were. `resolves` is a discriminated union over what the decision points at:

  | `target` | Settles | Overrides | Reaches |
  |---|---|---|---|
  | `leg_field` | a fact about a leg (`laundry_access` so far) | research on the same field | quantities: L4, L5 |
  | `gap_disposition` | what to do about a short capability | the sourcing rules, **including no-substitute** | sourcing: L4, L5 |
  | `slot_assignment` | which owned item answers a slot, or that it stays unfilled | the match scoring | sourcing: L4, L5 |
  | `inventory_update` | what the traveller owns changed | **`specs/wardrobe.json`** | sourcing: L4, L5 |

  `inventory_update` treats the wardrobe file the way `leg_field` treats research: the file is the baseline, the decision is the correction. A hand-maintained inventory is out of date the moment someone buys something, and the person knows what is in their cupboard. `acquired` for an item the file has never heard of must carry `attributes` including `satisfies` — an item with no weight vanishes from the capacity check and an item satisfying nothing answers no requirement, so the handler refuses it with the missing fields named rather than storing a stub. Acquiring changes what you own, never what the day demands, so it stops at the arithmetic and never reaches L3.

  All three outrank what L4 would otherwise conclude. That is the point of a decision: the traveller phoned the accommodation, or has decided to rent, or knows which of their own jackets they mean, and none of it is something the arithmetic can second-guess. `item_id: null` on a `slot_assignment` is a real answer — the slot stays deliberately unfilled, and the gap becomes `accept_risk` rather than something to source.
- `QUESTION#*` survives. A question already declined is not re-asked. A question with `status: "open"` was **raised by the traveller** rather than asked by the agent — something they volunteered that maps to no decision target — or, with `written_by: data:snow-exposure`, raised by the warehouse when a finding names a need no capability slot expresses (snow underfoot in the village; there is no slot for grip on snow or ice). Either way it is a need with no home in the vocabulary, recorded instead of a slot being invented. It exists so an unclassifiable statement stays visible: classifying something, finding no home for it and moving on is the same loss as never looking, with a step in front of it that resembles diligence.
- `LEG#*#RESEARCH#*` is append-only, keyed by `as_of`. Re-running research adds a record; it never overwrites one. The prior finding stays readable.
- `PROFILE`, `MATCH`, `REQUIREMENT#*` are regenerable and may be overwritten freely.

### Why the loop is necessary rather than decorative

Without L6, every user reaction re-runs the full pipeline — six legs of research for a laundry correction — or the plan silently goes stale while looking current. Both are worse than a model spending one call to work out that a laundry fact touches quantities and nothing else.

The loop terminates on the user, not on a step count. That is the correct stop condition: the plan is done when the person planning the trip says it is.

### Loop stop conditions

- User signals no further changes.
- Plan satisfies the capacity constraint and no gaps remain unresolved.
- Question budget exhausted for this session.
- No stage was invalidated by the last response — nothing left to recompute.

### Build note

L6 needs no new tools. It reads state through the existing read tools, invalidates through the store, and calls the existing stage entrypoints. The work is the decision logic and the invalidation rules — the pieces it operates on already exist. It is not a subagent, and it does not spawn: §7's spawn control is unchanged.

Estimated build: 30–45 minutes on top of a working L5.

## 8b. The MCP server — read-only access for AI clients

*Added to this document on 2 December 2026, after the server was built on 1 December. It records what exists in `src/mcp/`. It was not part of the original v1.1 design, and the warehouse and ontology it reads from are not yet specified here either (see the README).*

The pipeline (§7–§8a) writes trip state. The warehouse holds reference data about resorts and snow. The MCP server is a second way in to both, alongside the browser front end (§19): an AI client such as Claude Desktop or Claude Code asks a question, and the server answers from what is already stored. It runs no pipeline stage and makes no model call.

**This is not the stage servers.** §7 mentions MCP tools scoped to an L2 `query()`. Those are internal, built per stage, and can write findings into the store. This server is external, serves a client the system does not control, and cannot write anything.

### Rules

- **Read-only, enforced three ways.** Trips open through `TripStore` with its read-only flag set. The warehouse opens with DuckDB read-only, once per call, and closes afterwards, so `npm run data:transform` can still run while a client has the server up. Every tool is annotated `readOnlyHint`.
- **No spend.** No tool calls a model or the network. An answer costs nothing beyond the client's own tokens.
- **One function per answer.** `get_readiness` calls the same function as the trip page and the checklist export, and `get_coverage` calls the same function as the coverage page, so a page and a tool cannot disagree.
- **An error is an answer.** A failed call says what was missing and what to do next ("Call list_trips to see the trip ids"), never a stack trace. Input shapes are lenient and the handler validates, so the client reads a sentence, not a schema dump.
- **A trip id is not a path.** It names a file under the state directory, so only letters, digits, `-` and `_` are accepted.
- **Paths resolve from the repository root.** A client starts the server from an arbitrary working directory. `MCP_STATE_DIR` and `MCP_WAREHOUSE` override the defaults.
- **Missing data is reported, not filled.** An unmatched resort stays unresolved. A leg with no data for its months gets no snow line. A comparison between two different quantities is `not_comparable`, not `disagree`.

### Shape

Server name `backpacking-agent-data`, built on the official MCP TypeScript SDK, over stdio. Started with `npm run mcp`. It runs on the same machine as the client.

| Tool | Returns |
|---|---|
| `get_readiness(tripId)` | The verdict, the buy list grouped by where to get each thing, items owned but short, unresolved resorts and open questions, research that disagrees with the data, data caveats, and which parts are low confidence |
| `list_trips` | Every trip in state: id, name, dates, legs, which legs are ski legs, whether a plan exists |
| `get_itinerary(tripId)` | Trip META, legs and days, as L1 wrote them |
| `get_gaps(tripId)` | L4's gap list: disposition, quantity basis, and any decision that overrides it |
| `get_coverage(tripId, slot?, dayId?)` | Per capability slot and day: matched, gap or provided on site. With a slot or day: each cell's rationale, confidence and the stage that wrote it |
| `get_research(tripId, legId?, topic?)` | Findings with confidence and `as_of`, newest first, older records still listed. With no filter, an index |
| `get_lineage(key)` | For a trip-state key, the stage and timestamp. For a warehouse table, the SQL file that builds it and the tables it reads |
| `get_conditions(tripId, legId)` | For a ski leg: the matched resort, dataset values, the leg's conditions research, and a verdict per comparison |
| `get_data_quality(source?)` | Dataset card, license, and quarantine counts by rule |
| `get_snow_exposure(tripId, legId)` | For a ski leg: the snow line in each month, whether the village is above it, and which days are on snow |
| `get_ontology` | Classes, relationships, attributes, the closed vocabularies with their values, and the competency questions |

One prompt, `trip-readiness(tripId)`, which a client lists as a ready-made question. It tells the client to call `get_readiness` first, and to call `get_conditions` or `get_data_quality` only where the result flags uncertainty.

### Out, deliberately

- **Hosting.** No HTTP transport and no remote deployment. Trip state holds real dates and places, and a stdio server exposes them only to a client on the same machine. Hosting changes that.
- **Sign-in and per-user access.** The same boundary as "Accounts" in §12. A hosted server would need identity before anything else, so that each person reaches only their own trips.
- **Write tools.** Nothing here starts a run or changes a plan. A `plan_trip` tool would spend money on model calls, so it belongs behind the spend cap and single-run guardrails of §19, not in a server whose first rule is that it cannot spend.

### Tests

`tests/mcp-server.test.ts` calls every tool against saved trip state, checks the error messages, checks that `state/` is byte-identical afterwards, and starts the real server over stdio from another working directory. Criteria 17–21 in §13 are the ones it carries.

## 9. Data model

Persisted as trip state after each layer. Keyed `trip#leg#day`.

**Item** — `item_id`, `name`, `category`, `weight_grams`, `consumable`, `wash_before_reuse`, `criticality` (A/B/C), `owned`, `quantity_owned`, `replaceable_locally` (easy/hard/no), `rentable_locally` (easy/hard/no) *(new)*, `contingency`

`replaceable_locally` and `rentable_locally` are separate facts. A helmet in Val Thorens is expensive to buy and trivial to rent. §6 lists `rent` as a sourcing disposition, but v1's item record could only express buyability — so the rule could never fire from the data.

**v1.1 added the field to the model and not to the fixture**, which left the rule just as unable to fire: `specs/wardrobe.json` carried `replaceable_locally` on all 38 items and `rentable_locally` on none. It now carries both, and `rentable_locally` is **required** rather than optional in the schema — optional would mean rent-before-buy silently does not apply, which is the same class of failure as the netting mismatch above.

**Trip** — `trip_id`, `name`, `start_date`, `duration_days`, `party_size`, `bag_capacity_grams`, `pattern`, `laundry_preference`, `rental_openness`, `traveller` *(new)*, `work` *(new)*, `entry` *(new)*

**`pattern` enum.** Derived from six trips.

| Value | Evidence | What it drives |
|---|---|---|
| `hub_and_spoke` | Argentina, Europe exchange, Spain-Munich | One base holds full inventory; side trips carry a subset. Multi-echelon allocation |
| `continuous_movement` | Brazil | No base. Everything carried, every day. Single echelon |
| `sequential_bases` | France | A chain of bases, each holding everything, no central hub. Peak carried weight occurs on transfer days, not departure |
| `standalone` | Acatenango | One short self-supported push, often outfitter-supplied |

`sequential_bases` is new in v1.1 and is not a synonym for either of the others. There is no hub to leave things at, but there is also no daily carry — the bag sits still for a week, then moves. That distinction is what tells L4 where peak carried weight actually falls.

**`traveller` block** *(new)* — `nationality`, `residence`, `plug_standard_home`, plus any skill levels relevant to the trip (`ski_level_at_departure`, `french_level_at_departure`, and their targets).

Skill level is a requirements input, not biography. A beginner skier falls repeatedly and stands still during instruction, so the same day at the same temperature demands a warmer and more waterproof kit than it does for a competent skier. Without this field, L3 derives from weather alone and under-specifies.

**`work` block** *(new)* — `mode`, `home_timezone`, `trip_timezone`, `offset_hours`, `required_hours_local`, `work_legs`, `video_calls`, `days_off`, `hard_requirements`

`required_hours_local` is the field that does the work. A seven-hour offset means the working block runs 16:00 to midnight, which deletes evenings, forces all work to happen at the accommodation, and creates a video-call dress requirement covering the upper body only. None of that is derivable from "works remotely."

**`entry` block** *(new)* — `regime`, `allowance`, `days_used_this_trip`, `visa_required`, `passport_validity_required`, plus any pre-travel authorisations and their status

Documents are `criticality: A`, `replaceable_locally: "no"`, and pack-position-relevant — reachable at a border without opening the main bag. v1 had `passport` in the wardrobe file and nothing that reasoned about it.

**Leg** — `leg_id`, `trip_id`, `location`, `start_date`, `duration_days`, `role`, `accommodation`, `climate_band`, `laundry_access` (frequent/occasional/possible/none), `carry_mode` (base/subset_from_base/all_carried), `equipment_provided_on_site` *(new)*, `daily_load` *(new)*

`possible` is a distinct value, not a synonym for `occasional`: an Airbnb that might have a machine is a different planning input from a hostel that charges for one. Sizing treats it as `none` until L2.1 confirms.

**L1 may only declare `possible` or `none`** *(new in build)*. The full four-value vocabulary belongs to research findings, not to extraction. L1 reads prose and cannot confirm that a machine exists; `frequent` and `occasional` are things you find out, and finding out is L2.1's job. The restriction is in the Zod schema rather than the prompt because the first real L1 run returned `frequent` for Annecy on the strength of "should have a machine" — and since `possible` is sized as `none`, that upgrade does not make the plan slightly optimistic, it makes it short of something on the leg nobody had checked. `LEG#*` is write-once, so a wrong value here is permanent; L2.1's resolution lands as a research record and L4 reads it there.

**`equipment_provided_on_site`** is a list of capabilities the leg supplies and reclaims — skis, boots, poles, lift pass, meals, tents, sleeping bags. **L3 must subtract this before generating capability needs.** This is the change that fixes a wrong answer rather than a missing one: without it, a three-week all-inclusive ski trip generates a ski capability across 21 days, L4 finds nothing in the wardrobe, and the gap list recommends buying skis for a trip that includes them. The Acatenango entry in the trip history has the same problem in reverse — `[CONFIRM what was supplied]` is exactly this field, unnamed.

**`daily_load`** is one of `laptop_daily`, `daypack_only`, `full_pack`, `none`. §2 has always said daily load differs from trip load; nothing in v1's model recorded it. A laptop carried 42 days and used on 15 sizes the daypack from the wrong weeks in both directions.

**Day** — `day_id`, `leg_id`, `date`, `activity_type`, `elevation_band`, `exposure`, `notes`

**`activity_type` enum.** Derived from six trips. Multiple values per day are expected — a weekday during an MBA exchange is `study` plus `city`, and often `social_evening`.

| Value | Evidence | What it drives |
|---|---|---|
| `study` | Argentina, Europe, Spain, France | Laptop and notebook daily, smart-casual norm, indoor/outdoor swing |
| `professional` | Argentina, Europe, France | A presentable outfit. The norm you cannot improvise abroad |
| `professional_remote` *(new)* | France | Video calls. Presentable from the chest up only — a materially cheaper requirement than `professional`, and worn far more often |
| `language_exchange` | Argentina, Europe, Spain | Evening social setting. Presentable, not travel wear |
| `social_evening` | Brazil, Argentina, Europe, Spain, France | Going out. The most common reason people wish they'd packed one more thing |
| `city` | All six | Walking distance, variable weather, blending into local dress |
| `beach` | Brazil, Spain | Swimwear, quick-dry, sun exposure |
| `day_hike` | Brazil, Mount Baker | Trail shoes and daypack |
| `multiday_hike` | Argentina (Patagonia) | Full self-supported kit. Tightest constraint |
| `altitude_ascent` | Acatenango, Mount Baker | Wide temperature range within 24 hours, cold overnight, dust |
| `ski_resort_day` *(new)* | France | Lift-served, no approach sweat, no pack, high wind exposure, high UV on snow, waterproof shell mandatory |
| `ski_resort_day_beginner` *(new)* | France | As above plus: repeated falls into snow, long stationary periods in instruction and lift queues. Needs warmer layering and more genuinely waterproof gloves than the same day demands of a competent skier |
| `day_tour` | Argentina (Mendoza) | Smart-casual daytime, sun, moderate walking |
| `transit` | All six | Cabin bag limits, layering for planes, documents accessible |

**`professional`, `professional_remote` and `social_evening` are the values a terrain-based model has no concept of.** They cannot be derived from weather and cannot reliably be improvised locally in the right size or style. Splitting `professional_remote` out is not pedantry: fifteen video-call days and two Christmas dinners are different requirements, and testing whether one garment satisfies both is L4's job, not a foregone conclusion.

**The two ski values are separate for the same reason.** The difference between them is skill level, not terrain, and it changes the answer. Collapsing them loses the only case in the model where the traveller's competence — rather than the conditions — drives the requirement.

**`climate_band` enum.** Derived from six trips. Evidence strength varies enormously and the enum records it, because a rule learned from one leg is not a rule.

| Value | Legs | Trips | Strength |
|---|---|---|---|
| `temperate` | São Paulo, Buenos Aires, Uruguay | 2 | Supports a rule |
| `cool_wet` | UK, Netherlands, Denmark, Annecy | 2 | Supports a rule |
| `continental` | Czech, Austria, Munich | 2 | Supports a rule |
| `hot_dry` | Madrid, Sevilla | 1 | Weak |
| `hot_humid` | Rio | 1 | Weak |
| `temperate_highland` | Minas Gerais | 1 | Weak |
| `dry_continental` | Mendoza | 1 | Weak |
| `mediterranean` | Barcelona | 1 | Weak |
| `cold_wet_windy` | Torres del Paine | 1 | Weak |
| `cold_altitude` | Acatenango | 1 | Weak |
| `alpine_winter_low` *(new)* | Chamonix | 1 | Weak — no evidence yet |
| `alpine_winter_high` *(new)* | Val Thorens, Tignes | 1 | Weak — no evidence yet |

Only three bands appear in more than one trip. Everything else is n=1 and must be treated as a label rather than a learned pattern. A cross-continent match is weaker evidence than a match within one continent.

`alpine_winter_low` and `alpine_winter_high` are genuinely distinct: 1,000m in a sheltered valley and 2,300m above the treeline behave differently enough that one profile cannot serve both, and both differ from `cold_altitude` (dry, tropical latitude) and `cold_wet_windy` (sea level, maritime).

**Research finding** — `leg_id`, `day_id` (nullable), `topic`, `finding`, `source` (climatology | forecast), `as_of`, `confidence`, `provenance`, `conflicts_with`

**Attire profile entry** — `day_id`, `capability_needed`, `necessity` (required | recommended | optional), `rationale`, `confidence`

Generated by L3 from research alone, **net of `equipment_provided_on_site`**, before any wardrobe is considered.

**Requirement** — `trip_id`, `slot_role` or `item_id`, `qty_required`, `basis`, `longest_dry_run_days`, `rationale`, `confidence`

`basis` is one of `laundry-cycle`, `one-per-trip`, `per-day`, `stated-default`. `stated-default` must be surfaced as low-confidence rather than included silently.

**Gap** — `trip_id`, `capability_needed`, `recommendation` (buy_before / buy_en_route / rent / substitute / accept_risk), `reasoning`, `sourcing_window` *(new)*

`sourcing_window` names the leg where a `buy_en_route` item should actually be bought. Not all en-route legs are equal: a year-round town with real retail early in a trip is a materially different sourcing option from three weeks of captive resort pricing after it.

**`equipment_slot` enum** *(new in build)*. A closed vocabulary of capability slots, in `src/types.ts` as `EQUIPMENT_SLOTS`.

Two producers draw from it: a leg's `equipment_provided_on_site` and L3's `capability_needed`. That is the whole point of closing it. v1.1 described `equipment_provided_on_site` as "a list of capabilities" and left the strings free, so netting was string equality against an unconstrained list — and the first build run proved the hazard: the leg said `boots`, L3 said `ski boots`, nothing matched, and ski boots survived into the requirements for three all-inclusive weeks. The profile was well-formed, the tool passed, and the gap list recommended sourcing boots the trip included. Netting is now set membership over enum values.

Slots name a **function**, never a product and never a count — `insulating_midlayer`, not a brand; `presentable_top_video_call`, not "two shirts". Each carries a human label for terminal output and a `typically_rentable` default, the latter because a gap has no `Item` record to read `rentable_locally` from and rent-before-buy fires on gaps. L2.1 research overrides that default per leg.

Derived from the six trips plus the Mount Baker fixture. A trip needing a slot that is not there is a finding to record, on the same terms as every other vocabulary in this section.

**Leg granularity is a judgment call, and only the invariants are asserted.** Where one base is used for two purposes — a course week and a Christmas week in the same flat — splitting it or not is a defensible call either way, and repeated L1 runs on the same fixture return 5, 6 or 7 legs for the France trip. Nothing downstream breaks: `activity_type` is per day, so the information survives either choice, and quantities are sized from days rather than from legs.

What is **not** negotiable, and is checked in `write_itinerary` rather than hoped for:

- the day count equals `duration_days` exactly
- leg durations sum to the same number
- legs are contiguous, with no gap and no overlap
- every day belongs to a declared leg, and its date matches its position in that leg

Assert those. Do not assert a leg count.

**Implementation contract.** `src/types.ts` is authoritative for field names and shapes; this section is the conceptual model. When they disagree, one of them is a bug.

## 10. Constraints and rules

- **Supplied-equipment netting.** *(new)* Capabilities listed in a leg's `equipment_provided_on_site` are subtracted before requirements are generated. They never appear as gaps.
- **Contingency carve-out.** Items flagged `contingency: true` are never cut for weight and never treated as waste. Non-use is the expected outcome.
- **A-tier escalation.** Any proposed reduction to an A-tier item triggers `ask_user` first.
- **No-substitute sourcing.** Items with `replaceable_locally: "no"` are always `buy_before`, regardless of cost or weight.
- **Local-availability default.** Items with `replaceable_locally: "easy"` default to `buy_en_route` unless a commit date says otherwise.
- **Rent-before-buy on short legs.** *(new)* Where `rentable_locally` is easy and the capability is needed on one leg only, prefer `rent` over `buy`.
- **Replenishment sizing.** Washable item quantities derive from the longest run of consecutive days without laundry, **across leg boundaries**, not from trip duration.
- **Skill-adjusted requirements.** *(new)* Where `traveller` records a skill level, L3 adjusts for it. A beginner is stationary and falls; the requirement is warmer and more waterproof than the temperature alone implies, and the rationale is recorded so it isn't optimised away as over-packing.
- **Work-block requirements are hard.** *(new)* Where a `work` block exists, power, connectivity and the call-facing garment are `criticality: A` on work legs.
- **Confidence flagging.** Requirements derived from defaults are marked low-confidence.
- **Conflict recording.** Contradictory findings are recorded with `conflicts_with`, never silently resolved.
- **Scope detection.** A trip requiring capabilities outside the model — skills rather than equipment — is flagged, not planned for.

## 11. Model vs. code split

Unchanged from v1 except for the L6 rows, which v1 had no stage for.

| Deterministic code | Model judgment |
|---|---|
| L1 schema extraction from parsed text | L2 — which query to run next, when to follow up |
| L4 wardrobe join — matching a capability to owned items | L2 — assigning confidence to a finding |
| Weight sums and capacity enforcement | L3 — weighing conflicting research |
| Replenishment arithmetic from laundry cycle | L5 — how to phrase a question, interpreting the answer |
| Netting supplied equipment from requirements | Buy-before vs. buy-en-route vs. rent reasoning |
| Reading and writing trip state | Leftover items L4 can't match cleanly |
| Batching independent calls | |
| **L6 — which stages a named topic reaches** | **L6 — which topics a correction changed** |
| **L6 — which keys may be dropped, by lifecycle** | |

The L6 rows are the split §8a gets wrong if it is read quickly: the model classifies the correction, code computes the reach. Both halves are in `src/l6/invalidate.ts`, and neither is in the prompt.

Arithmetic and matching stay in code because they must be right every time. Judgment goes to the model because that's where it adds something code can't.

## 12. Scope

**In:** long-stay travel with a single carried bag; study, work, and social legs; hiking and instructed-sport legs as trip types; research; requirements derivation; gap analysis; packing list; conversational interface with terminal output.

**Out, deliberately:**
- **Booking anything.** No flights, no accommodation, no reservations, no payments.
- **Recommending places.** Not where to stay, eat, or go.
- **Choosing a destination.** The trip is decided before the agent sees it.

  These three are one boundary, stated three ways because "travel agent" invites all of them. The agent plans and monitors the logistics of a decision already made. Every one of them would need a different kind of evidence — inventory, availability, price, taste — and none of it is what this system holds. A plan that is right about your bag and wrong about your hotel is worse than no hotel opinion at all.
- **Allocating shared gear across travellers.** The plan is built as if travelling alone. See the solo note below.
- Photo ingestion of wardrobe.
- Technical mountaineering planning. Where a trip needs a capability rather than an item — glacier travel, roped teams, avalanche rescue — the agent names it, flags it, and recommends instruction or a guide. **Flagging is not refusing:** the trip is still planned and the technical gear still appears in the gap list, usually as `rent`. What the agent must not do is imply that owning the equipment confers the competence to use it.
- Short single-destination and checked-luggage travel where capacity isn't binding.
- Live pricing, retailer integration, booking.
- Dashboard, mobile, sync.
- **Accounts.** There is a browser front end (`app/`, §19) and a mode in which invited people submit their own trip behind a single-use code — so "GUI" and "multi-user" are no longer out, and this line said they were long after they had been built. What remains out is identity: no sign-in, no per-user data model, no tenancy. A visitor's trip is reachable by an unguessable URL and nothing else, which is a capability, not an account.
- Reconciliation, post-trip logging, constrained optimisation — all `spec-v2.md`, all requiring history that doesn't exist yet.

### Solo by construction

**The plan is built as if travelling alone, because that is the only thing knowable at departure.** Who else is there, what they own, and whether they will actually share it are all facts about a future conversation. Planning against them means planning against a guess, and the failure is asymmetric: assume a companion brings the first-aid kit and nobody brings one.

So there is no allocation of shared gear across travellers. Two people on the same leg get two complete plans, which is correct and slightly wasteful, rather than one plan split two ways, which is efficient and occasionally wrong about the thing you needed.

`party_size` currently sits on the Trip record and **nothing reads it** — it is declared in the schema, set by the fixtures, and never consulted by L3, L4 or L5. What to do about that is §16.

## 13. Acceptance criteria

Criteria 1–11 carry over from v1. 12–16 are new and come directly from the France trip. 17–21 cover the MCP server (§8b) and were added with it.

1. **Given** a trip and wardrobe, **when** the agent runs, **then** every quantity traces to research or a stated default.
2. **Given** legs with differing laundry access, **when** quantities are derived, **then** washable counts come from the longest run without laundry **across leg boundaries**, not trip duration.
3. **Given** a requirement not covered by owned items, **then** the gap list recommends one of the five dispositions with reasoning.
4. **Given** an item marked `replaceable_locally: "no"`, **then** it is `buy_before` regardless of cost.
5. **Given** contradictory findings, **then** the agent records the conflict rather than silently choosing.
6. **Given** an A-tier item proposed for reduction, **then** it escalates first.
7. **Given** a contingency item, **then** it is never cut for weight.
8. **Given** independent research topics, **then** it issues them concurrently.
9. **Given** a failed tool call, **then** the gap is logged and not fabricated.
10. **Given** total packed weight exceeding `bag_capacity_grams`, **then** the overage is stated rather than the list silently trimmed.
11. **Given** a trip needing a capability outside the model, **then** it produces both a scope flag naming the capability AND a plan for the rest of the trip. Neither alone passes.
12. **Given** a leg with `equipment_provided_on_site`, **when** requirements are derived, **then** those capabilities generate no gap of any disposition — not `buy`, not `rent`. *(The failure mode is a wrong answer, not a missing one.)*
13. **Given** a leg with `daily_load: laptop_daily` and legs without, **when** the list is produced, **then** carried weight and daily-carry weight are reported separately, and peak carried weight is identified by day.
14. **Given** a `work` block with an offset that places the working hours in local evening, **then** accommodation requirements include a desk and call-grade connectivity, and a `professional_remote` garment requirement is generated and quantity-sized against the number of work days rather than the number of `professional` days.
15. **Given** a `traveller` skill level below competent for an activity, **then** the derived requirement is warmer or more protective than temperature alone implies, and the rationale is recorded.
16. **Given** a `buy_en_route` item and legs with materially different local availability, **then** the gap names the leg where it should be bought.
17. **Given** any sequence of MCP tool calls, **then** `state/` is byte-identical afterwards, and every tool is annotated read-only.
18. **Given** an MCP tool call with a missing or unknown argument, **then** the error names what was missing and what to call next, with no stack trace.
19. **Given** the warehouse has not been built, **when** a tool that reads it is called, **then** the error gives the commands that build it.
20. **Given** the MCP server is started from a working directory other than the repository root, **then** it still finds trip state and answers `list_trips`.
21. **Given** a ski leg with no data for its months, **when** `get_snow_exposure` is called, **then** it returns no snow line rather than an estimate.

## 14. Failure behavior

- **Tool error:** retry once, then continue with the gap logged.
- **Research returns nothing:** mark low-confidence, apply a documented default, flag for user review.
- **User declines a question:** leave state unchanged, record it as outstanding.
- **Partial batch failure:** proceed with what returned, log what didn't.

## 15. Assumptions and risks

| Assumption | Risk if wrong |
|---|---|
| Web research is reliable for climate and local availability | Requirements derived from stale or wrong information |
| Laundry access is predictable from accommodation type | Quantities wrong in the direction that matters most |
| Climate bands generalise across continents | A "temperate" leg in Europe and Latin America behave differently |
| What a leg supplies is researchable | The netting rule fires on bad data and drops a real requirement |
| The user will log post-trip data eventually | v2 never becomes possible |

**Cold start:** v1 has no history to learn from. The research capability is what makes it useful on day one.

## 16. Open questions

Carried over, minus the ones the France trip answered.

1. What is the right question budget per session?
2. How should items bought mid-trip enter the inventory?
3. How wide should a research batch be before it becomes unwieldy?
4. What is the `match_score` threshold in L4 — the cutoff between an assignment and a gap?
5. What buffer goes on top of the longest laundry-free run? Starts at +1.
6. What concurrency cap does the leg fan-out need?
7. *(new)* Should `equipment_provided_on_site` be researched by L2.1 or asserted by the user in L1? Asserting is reliable but only works when the user knows; researching is general but can be wrong in the direction that drops a real requirement. Currently: asserted in L1, confirmed by L2.1, conflict recorded if they disagree.
8. *(new)* Is `professional_remote` genuinely satisfiable by the same garment as `professional`? L4 should test rather than assume, but the test needs an attribute vocabulary that distinguishes upper-body presentability from a full outfit.

9. *(new)* **`party_size` is on Trip and should be on Leg.** It is a leg property wearing a trip property's clothes: you can start alone, share a leg, and finish alone, and the Mount Baker fixture declares a party of two for a three-day trip that would in reality be one leg of a longer solo one. Nothing reads it today (§12), so moving it costs a schema change and a fixture edit and breaks nothing.

   **What it would take to mean something.** The same shape as netting against what a location supplies: a declared companion inventory, subtracted before requirements are generated. `equipment_provided_on_site` already does exactly this for a leg that issues gear — a companion who brings the stove is, structurally, a leg that supplies a stove. What is missing is not the mechanism but the evidence: the leg's supplies are a fact about a booking, and a companion's are a fact about a person who has not packed yet. It needs a confidence and an as-of like any other finding, and a rule for what happens when the companion does not turn up with it.

   **Do not build it.** Until then, `party_size` moving to Leg is a correctness fix for where the field lives, not a feature.

   **What changes for Mount Baker either way:** nothing in the plan. The fixture declares `party_size: 2` and the plan it produces is already a complete solo kit, because no code consults the field. Moving it to Leg leaves the output byte-identical. The only thing that changes is that the record stops implying a capability the system does not have.

10. *(new)* **Meeting people en route changes sourcing, not packing**, and needs nothing new. Someone lending you a shell, or splitting the cost of one, is a decision about how a gap gets closed — which is exactly a `gap_disposition`, already in the `resolves` union and already outranking what L4 would otherwise conclude. It is recorded as a decision, it survives re-plans, and it replays into the arithmetic. No new field, no new target.


**Answered by v1.1:** climate bands are structured, drawn from six trips, and carry an explicit evidence-strength column. `pattern` needs four values, not two.

## 17. Interaction design

**Principles.** The agent narrates reasoning, not mechanics. Every quantity is traceable to its basis. Questions are rationed and never batched. Defaults are visible and overridable.

**Trip intake.** Prose, not a form. The research capability exists so the user doesn't supply what's publicly knowable — but what a leg *supplies*, what hours they work, and what they can already do are not publicly knowable, and L1 must ask.

**Inquiry.** Lead with the finding, then the question. Offer options but keep free text open. Show what the answer will change. Allow deferral. Make the question budget visible.

**Output.** Packing list grouped by category, with quantity, basis, and running weight against the ceiling. Carried weight and peak daily-carry weight reported separately. Low-confidence items marked, not hidden. Gap list grouped by recommendation, `buy_before` first because it's the only one with a deadline, with the sourcing window named for `buy_en_route` items.

**v1 is terminal text.** Plain ASCII — no emoji or box-drawing.

## 18. Effort estimate

v1's estimate of "roughly a day" for the forward flow was optimistic. It costed the happy path and not the debugging, the schema mismatches, or the open questions — several of which are not tasks with durations.

| Capability | Revised estimate |
|---|---|
| Environment, auth, first working model call | 4–8 hrs |
| L1 — text to legs and days, with elicitation | 12–16 hrs |
| State store | 4–6 hrs |
| L2 research fan-out | 15–25 hrs |
| L3 profile synthesis | 8–12 hrs |
| L4 join plus quantity arithmetic, with tests | 10–15 hrs |
| L5 conversation loop | 8–12 hrs |
| L6 re-plan loop — invalidation table, reach, replay | 10–15 hrs |
| Glue, debugging, iteration | as much again |

**Recommended vertical slice:** L1, a real state store, and the quantity arithmetic. Roughly two weekends. That demonstrates acceptance criteria 1 and 2 — the two that carry the supply chain argument — and it is the deterministic half of the system rather than the prompt-wrangling half.

## 19. Deployment

Unchanged from v1. Built on the Claude Agent SDK with JSON files as state behind the interface a key-value store will later use. Trip state wants a store keyed `trip#leg#day`.

**Guardrails:** cap subagent spawn depth, set a concurrency limit, set a budget ceiling. Cost is dominated by L2 fan-out.

**Two deployments, since v1.1.** A read-only viewer that serves plans already produced — no credentials, no writes, and nothing in it that can spend — and an interactive one where invited people start their own run behind a single-use code, with one run at a time and a hard spend cap. The second needs the first's guardrails plus a per-run envelope, because the per-stage ceilings do not add up to a bounded number: L6 re-runs L3 and L5. The full environment for each is in the README; this section is the shape, not the checklist.

## 20. Acceptance fixture

**`trip-to-plan.json` should be replaced.** The Mount Baker fixture is a three-day glaciated summit for two people, and per `CLAUDE.md` its `expected_agent_behaviour` array is the system's acceptance test. That makes the most-tested behaviour in the system a mountaineering carve-out, in a specification whose §2 says that isn't what this is for.

**Use the France trip as the primary fixture.** It exercises `study`, `professional`, `professional_remote`, `social_evening`, `city`, `transit` and both ski values; three climate bands; `sequential_bases`; supplied equipment across three legs; a work block with a seven-hour offset; a 20-day laundry-free run crossing four leg boundaries; and a `buy_en_route` sourcing window that matters. That is the model this specification actually argues for.

**Keep Mount Baker as a secondary fixture** for criterion 11 alone. Scope detection is a real requirement and it needs a test — it just shouldn't be the headline one.

**Status: specified, never exercised.** The file now lives at `fixtures/trip-to-plan.json`, alongside the fixtures it sits beside conceptually rather than in `specs/`, where nothing read it either. It has never been run, and it cannot be run as it stands for two independent reasons. It is **pre-parsed** — legs and days already extracted — while the entrypoint hands a file to L1 as prose for L1 to extract. And it is **v1-shaped**: `pattern: "single_echelon"` is not a value in the `pattern` enum this section's own §9 defines, `elevation_band` and `exposure` are free text where §9 now closes both, and legs carry no `climate_band`, `carry_mode`, `equipment_provided_on_site`, `daily_load` or `start_date` while the trip carries no `traveller`, `work` or `entry` block. It would fail `itinerarySchema` in roughly eight places.

So criterion 11 has a fixture named for it and no test behind it. What closes that is a prose fixture written from this file's `description`, keeping `expected_agent_behaviour` as the acceptance criteria — the trip is worth testing, this shape of file is not the way to test it.
