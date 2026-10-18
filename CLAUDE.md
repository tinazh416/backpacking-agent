# Working in this repo

Read `specs/spec-v1.1.md` for the architecture and `BUILD.md` for tonight's scope. This file is the set of rules that are easy to violate while writing plausible-looking code.

## Hard rules

**This is a long-stay travel planner, not an expedition planner.** Weeks or months out of one bag, usually with a base, usually with a study, work, or social component. A hiking or instructed-sport leg inside a longer trip is in scope, and it is the tightest constraint the system handles.

Where a trip needs skills rather than gear, L1 sets `scopeFlags`, names the capability, recommends instruction or a guide — and then keeps planning. Flagging is not refusing. A run that produces no flag has lost the boundary; a run that produces only a flag has over-corrected.

**The vocabularies are not invented.** `activity_type`, `climate_band` and `pattern` all come from six real trips — five in `specs/trip-itineraries.md` plus the France trip in `fixtures/`. Spec §9 records how much evidence sits behind each value. Adding a value should mean a real leg needed it. Do not add a climate band because it looks like a gap in the taxonomy.

**The failure mode is drift back into a terrain model:** elevation, shells, layers, and nothing else. If you are adding `activity_type` values and they are all terrain, or writing a prompt that says "summit day", you are rebuilding the model the spec explicitly rejects. `professional`, `professional_remote` and `social_evening` cannot be derived from weather and cannot be improvised abroad in the right size. They stay.

**`activity_type` is a list, never one value.** A weekday during a study exchange is `["study","city"]` and often carries `social_evening`. Collapsing it drops the requirement users actually notice.

**Netting comes before requirements.** A leg's `equipment_provided_on_site` is subtracted before L3 generates capability needs. This is the one rule whose violation produces a *wrong* answer rather than a missing one: skip it and a three-week all-inclusive ski trip generates a ski requirement across 21 days, L4 finds nothing owned, and the gap list recommends buying skis for a trip that includes them.

**Carried is not used.** `daily_load` at leg level is what separates trip load from daily load. A laptop carried 42 days and used on 15 sizes the daypack from the wrong weeks in both directions.

**Quantities are arithmetic, never judgment.** How many of a thing to carry comes from the longest run of consecutive days with no laundry, **across leg boundaries**, plus a buffer. Never from trip length, and never from a model. If a prompt anywhere asks for a count, that is a bug.

**`laundry_access: "possible"` is not `"occasional"`.** An Airbnb that might have a machine is a different planning input from a hostel that charges for one. Sizing treats `possible` as `none` until L2.1 confirms.

**L1 writes `possible` or `none`, never `frequent` or `occasional`.** Enforced in the Zod schema, not the prompt. Extraction cannot confirm a machine exists — that is a finding, and findings are L2.1's. L1 returned `frequent` for a "should have a machine" on its first real run, and because `possible` sizes as `none`, that is short kit on the leg nobody checked. Legs are write-once, so the resolution arrives as research and L4 reads it there.

**L3 output is wardrobe-agnostic.** Slots describe function — "insulating midlayer, packable" — never products, never counts. L3 has no read access to the wardrobe and should not be given any.

**L4 never calls a model.** It is pure functions over records. If you find yourself wanting a model there, the attribute vocabulary is too loose — fix that instead.

**Do not add subagents.** The stages have a known shape and count: L1 through L5 in the pipeline, plus L6, the re-plan loop that runs the pipeline rather than sitting inside it (spec §8a). That is the whole set — six, and no more without changing the spec first. If a stage seems to need delegation, it needs a parallel `query()` instead. L5 is the only stage that may spawn; L6 re-invokes existing stage entrypoints and never spawns anything.

**L6 is not built until L5 works.** It has nothing to loop over otherwise. Its build-order position is in `BUILD.md`.

**L6 decides what changed; the code decides how far it reaches.** The model names the topics a correction invalidated. If you find yourself writing a map from user responses to stage sets, you have replaced the one judgment that makes this a loop rather than a pipeline with a rerun script.

**Reach is a property of the finding, not the branch.** `logistics:laundry` changes how many to carry and never whether the day needs it, so it reaches L4 and stops. `logistics:inclusions` changes what the profile subtracts, so it reaches L3. Both are L2.1. Treating a branch as one thing made a confirmed washing machine regenerate the whole profile for $3.17 while L6 was reasoning, correctly, that it should not. The mapping is `TOPIC_EFFECTS` in `src/l6/invalidate.ts`; an unclassified topic reaches everything.

**L6's replannable set is L3, L4 and L5, and `L5` means the plan, not the conversation.** The runner recomposes it with `renderPlan` and hands it back; it does not re-enter L5. It must not: L6 is invoked *with* L5's answers, so an answer given inside a pass could not reach the pass that is running, and the question budget would reset every pass. A re-plan that did not reach L5 at all would leave the traveller reading the numbers their own correction had just superseded.

**`ran` is measured, and there is one place that appends to it.** `src/l6/runner.ts` is a `Record<ReplanStage, Handler>` iterated over `STAGES`, not a run of `if` blocks each with its own `ran.push` — that shape is a hand-maintained list that drifts the moment a stage is added, which is the planned-vs-ran bug one level down. The Record makes a new stage a compile error until it is handled. A stage that throws is caught and its dependents skipped; it does not reach `ran`, and the model is told that the keys it was going to regenerate are now missing, because `applyInvalidation` drops them before the runner is called.

**Report what ran, not what was planned.** `L6Pass` carries `ran` beside `stages` because they differ, and reporting the plan as the outcome is how a pass that ran L4 alone was written up as having re-run L4 and L5 — a claim that stood in RUN-NOTES until someone asked which path L5 had run by.

**A not-re-run message is a tool result, not a log line.** The model reads it and acts on it, so it has to be true of the stage it is attached to. One generic message explaining that research is append-only could only ever reach L5 — `ReplanStage` excludes L2 — which made it false everywhere it appeared.

**A re-plan cannot re-run research.** Appending findings under a new `as_of` is a refresh — `npm run resume` — not something a correction does silently. L6's replannable stages are L3, L4 and L5 only.

**A decision only reaches the arithmetic if it carries `resolves`.** Prose is for the person; `resolves` is what L4 can read. A decision without it is inert — the traveller watches it be acknowledged and nothing changes.

`resolves` is a discriminated union on `target`: `leg_field` (a fact about a leg, `laundry_access` so far), `gap_disposition` (what to do about a short capability), `slot_assignment` (which owned item answers a slot, or `item_id: null` for deliberately unfilled), `inventory_update` (what they own changed). **All four outrank what L4 would otherwise conclude** — including no-substitute sourcing, and including `specs/wardrobe.json` itself. The file is a baseline someone maintains by hand; the decision is the correction. Read them through `src/l4/decisions.ts` and `src/l4/inventory.ts`; no caller should narrow the union itself.

**An acquired item must be usable or refused.** `inventory_update` with `acquired` and an unknown `item_id` needs `attributes` including `satisfies`: no weight means it vanishes from the capacity check, no slots mean it answers no requirement. The handler refuses it and names what is missing rather than storing a stub L4 will skip.

**A volunteered statement that maps to no target becomes an open question.** L5 checks every reply for anything beyond the answer, classifies it, and records what does not fit as `QUESTION#*` with `status: "open"`. Dropping it after classifying it is the same loss as never looking, with a step in front that resembles diligence.

**`allowedTools` is the enforcement point for a stage's lane.** Each stage builds its own MCP server and passes an explicit `allowedTools` array to `query()`. That array is the boundary — not a comment, not a table somewhere else. The absences are what do the work: L3 cannot read the wardrobe because no such tool exists in its lane, and L2 cannot spawn because `Task` is not in the list, which is what "spawn depth 0" means in practice.

There was a `src/tools/registry.ts` describing the lanes in parallel. Nothing referenced it, it drifted from the arrays within a few stages, and it is gone. A second source of truth for a security boundary is worse than none: it reads as authoritative and is not. If you want the lanes documented, document them where they are enforced.

**Never trust a call's final message about what it wrote.** Re-read the store and check.

## The rules that live in code, not in a prompt

L4 enforces these. None of them are a model's call:

- `equipment_provided_on_site` capabilities generate no gap of any disposition
- `replaceable_locally: "no"` → always `buy_before`, whatever the cost
- `replaceable_locally: "easy"` → `buy_en_route` unless a commit date says otherwise
- `rentable_locally: "easy"` on a single-leg need → prefer `rent` over `buy`
- `contingency` items are never cut for weight, never counted as waste
- `criticality: "A"` escalates to the user before any reduction
- Washable quantities come from the longest laundry-free run across legs
- Every quantity carries a `basis`; `stated-default` is marked low-confidence
- Contradictions go in `conflicts_with`, never silently resolved

## State

Persist after each stage, keyed `trip#leg#day`.

- `META`, `LEG#*`, `LEG#*#DAY#*` — write once in L1, never update
- `LEG#*#RESEARCH#*` — append-only, keyed by `as_of`
- `PROFILE`, `MATCH`, `REQUIREMENT#*` — regenerable, overwrite freely
- `DECISION#*` — human-authored, must survive refresh and replay into L4
- `QUESTION#*` — deferred or declined; recorded so it is not re-asked
- `TELEMETRY#*` — append-only, keyed by the instant the run started. One record
  per run: per stage its duration, cost, tool calls and turns against the cap,
  and for L2 the same per call keyed by leg and branch. Written by whoever
  drives the run, never by a stage, and read by `npm run runs <tripId>`
- `RUN` — where a web-driven run has got to and the question it is waiting on. Bookkeeping, overwritten freely by `src/web/`, read by no stage, and not regenerable: L6 is refused if it tries to drop it

L6 invalidation obeys that list exactly: overwrite the regenerable keys freely, append to research, never touch the write-once keys. It refuses `TELEMETRY#*` for its own reason: no stage regenerates it, so dropping it buys nothing and costs the only record of what produced the plan. A correction that alters the itinerary itself is a new trip — say so rather than mutating `LEG#*`.

## The web app

`app/` is a Next.js front end on the same pipeline; `src/web/` is everything it adds. `npm run web`.

**The page renders trip state and nothing else.** A run's stage, its pending question and its plan are all read from the store on each poll. Anything kept only in a React component or a module variable is lost on refresh, which is the one thing the web app promises not to do. A run still does not survive the server process — the pipeline is running in it — and the view says `interrupted` rather than pretending.

**An answer is a write to state, not a call into the asker.** `recordAnswer` writes the `QUESTION#*` record and flushes; the asker polls state until it is settled. Nothing resolves a promise, which is what lets a route hand an answer to a run it has no handle on, and what makes an answer accepted a tick before a crash survive it. Do not reintroduce a resolver: the record is also what makes `askUser`'s existing short-circuit pick the answer up on a later run over the same trip.

**A timeout may defer, never default.** A deferrable question defers itself after `DEFER_AFTER_MS` so a closed tab does not hold a run open. A non-deferrable one waits without a deadline, because the only alternatives are inventing a value or ending a run over something that was answerable up front. That bound is acceptable *because* the three L1 requires are collected before the run starts — if you make a new question non-deferrable, you own that wait.

**The form is the asker for the three elicitations.** `startRun` files `bag-capacity`, `laundry-preference` and `rental-openness` as answered `QUESTION#*` records before the pipeline starts, and refuses to start without them. This is not a way around the elicitation rule: `askUser` and `write_itinerary` read the same records and are unchanged. The rule is that L1 must not *default* them, not that a terminal collects them. They live in `src/elicitations.ts` — a bare module, so the read path does not pull in Zod and the schemas.

**A watcher shares the run's store.** `runPipeline` takes `store` for this. A second `TripStore` on the same trip flushes its own copy of the records over the first one's.

**Every ending writes a terminal status, and the page's copy lives in `app/status.ts`.** `queued`, `running`, `awaiting_answer`, `parked`, `abandoned`, `failed` and `interrupted` are seven different things to be told, and the reader acts on the difference. The rule each line is held to: **true of this state and of no other.**

`finish()` used to write a status only on the parked branch, so an abandoned or failed run sat at `running` with nothing behind it — which the page reads as `interrupted`, whose copy asserted the server had stopped. It had not. That sentence cost two people twenty minutes of hunting a crash that never happened. **A status message that lies costs more than a missing one**: `interrupted` now claims only what it knows, which is that nothing is working on the trip right now. Keep the copy in the one table so it can be read as a set — that is the only way the contradiction was ever going to be visible, and `tests/status-copy.test.ts` asserts no two states say the same thing.

**A parked run is not a failed one.** A run idle past `PARK_AFTER_MS` gives back the global run slot *and its budget reservation*, and keeps everything else: state on disk, question still pending, URL still working. An answer re-queues it and it restarts from disk. Do not make parking clear the pending question, and do not report it as `interrupted` — a visitor told their run died when it is sitting exactly where it should be will not come back.

**Parking rests on `askUser`'s short-circuit, deliberately.** A resumed run reaches the same question, finds the `QUESTION#*` record already settled, and carries on without asking. That is the only reason tearing a run down and restarting it is affordable, so it is load-bearing rather than incidental: `tests/invite.test.ts` tests it on its own, with no runner around it. The same mechanism recovers a run a restart killed.

**An aborted stage reports $0, and that is not the same as costing nothing.** Cost arrives only on the SDK's `result` message, which an aborted `query()` never emits — so a stage that is parked, abandoned or killed records `cost_usd: 0` for work that really happened. Never settle a budget from a stage total on the failure path. Spend is reported as it lands (`StageLimits.onSpend`, per L2 call and per stage) and written through to the ledger immediately; what the interrupted call spent is kept as `unmeasured_usd`, a **ceiling, not an estimate**, because over-counting is the only error that leaves a cap meaning anything and a guess would launder an invention into a measurement.

**Classify a stop by unwrapping the error, never by matching its top.** A stage wraps the caller's abort reason so the message names the stage. `stopReasonOf` walks the chain with `causeOf`. When that wrapping dropped the cause, every park was classified as a *failure*: deleted from the queue, left at `awaiting_answer`, unreachable by any answer — and the tests passed throughout, because the fake pipeline threw the abort reason straight through and never modelled a stage translating it. **A fake that models the happy shape of an abort tests nothing about aborts.**

**A parked run releases its reservation and settles what it spent.** Both halves. Keeping the envelope would let one closed tab hold a third of the cap forever and the demo would stop working with nothing visibly broken; releasing it without settling would hand the same dollars out twice. Settling reads `TELEMETRY#*`, because the recorder writes it on the failure path too and nothing else kept the number.

**The per-run envelope is what makes the cap hard.** The per-stage ceilings sum to about $65 — L6 re-runs L3 and L5 up to `MAX_PASSES` times — which is more than the whole demo budget, so reserving the true worst case would let no run start. Instead a run gets `RUN_BUDGET_USD`, checked between stages and passed to each stage as the lower of it and the stage's own ceiling, and the reservation is exactly that. If you add a stage, give it `StageLimits` or it is outside the envelope.

**`CONTROL_DIR` is one switch for the whole gate.** Set, and codes, the queue and the cap are all on. Unset, none of them are and the app behaves as it always has. Do not add a half-gated mode: it reads as protected and is not.

**Control state moves under one synchronous write.** Consuming a code, reserving budget and taking the run slot are one transition. `mutate()` reads, applies and writes with no `await` inside — an await in that window is exactly how two visitors spend one code, and it would be invisible until it happened.

**Two instances cannot share this.** The slot, the codes and the ledger are variables in one process behind a JSON file. A second instance refuses to start rather than running wrong. If you make the deployment scale, this design is gone, not strained.

**`PUBLISHED_DIR` is the isolation boundary.** Unset, there is one state directory and the home page lists all of it. Set, the catalogue is that directory alone, visitor trips live in `STATE_DIR` and are reachable only by their own URL, and nothing constructs a writable store over the published one. Trip ids carry random bytes because with no accounts the URL *is* the capability — a readable slug alone made `/trips/paris-trip` guessable. Keep the guarantee in the layout: do not add a route that lists `STATE_DIR`, and do not widen `openStore` to write to the published directory.

**The plan view is `renderPlan`.** Do not rebuild the plan as components from `MATCH`: that is a second composition of the same plan, and L5 is asking questions about the first one.

**The stages do not know about the web.** A web concern that seems to need a change in `src/stages/` belongs in the `Asker` or in `RunOptions`.

## Prompts are files

System prompts live in `src/prompts/*.md` and load at runtime. Edit the markdown, not string literals in the stage modules. If you change a prompt's output contract, update the Zod schema in the same commit.

## The spec

`specs/spec-v1.1.md` describes what this is. Two rules keep it worth reading.

**If a build changes a behaviour the spec describes, update the spec in the same commit.** Not afterwards, not in a cleanup pass. A spec that lags the code by one commit is still trustworthy; one that lags by ten is a document people stop opening, and then the next person builds from it anyway.

**If the spec was wrong rather than out of date, say so in `RUN-NOTES.md`.** Those are different failures and the distinction is worth keeping. Out of date means we changed our minds and the spec had not caught up. Wrong means it described something we never built, or described it in a way the build showed to be incoherent — and that is a finding about the design, not bookkeeping. The spec gets corrected; the note records that it was corrected and what the build learned.

**The spec is not a historical record.** A section describing something we did not build is worse than no section, because it will be believed. Delete it, or rewrite it to say what is actually there. If the earlier intent is worth preserving — and it usually is, because the reason something was abandoned is the expensive part — that belongs in `RUN-NOTES.md`, which *is* a historical record and is read as one.

## Tool handler conventions

A handler error does not stop the agent loop — the SDK returns it to the model as a tool result. So the error text **is** the repair instruction.

- Name the field and the day: `day 4: exposure missing`
- Say what to do: `Lower confidence on day(s) 2, 3`
- Never return a bare exception or stack trace

Zod validates shape. Anything requiring knowledge of the itinerary — day coverage, date alignment, whether research contradicts what L1 declared — is a handler check against the store, not a schema rule.

**A tool declares a lenient shape and validates in the handler.** Pass the
`*ToolShape` from `src/schemas.ts`, never `someSchema.shape`. The MCP server
validates tool input *before* the handler runs, and its rejection is a raw Zod
dump — 76,452 characters for one empty `legs` array, with none of
`compactIssue`'s collapsing, because that code only sees payloads the MCP layer
let through. L1 read one of those, concluded the trip_id was burned, forked it,
and deadlocked. `lenient()` wraps a schema in `.catch()` so it cannot reject;
the JSON Schema the model sees is unchanged.

That holds only while the catch function survives being called with no
argument, which is how Zod finds a JSON Schema default. `({ value }) => value`
does not, the shape becomes unconvertible, and the SDK's MCP server lists no
tools and reports nothing. Every stage ran without its tools for two days that
way. `tests/tool-shapes.test.ts` compares each `*ToolShape` to its strict
schema; if it fails, no stage has tools.

Every stage also passes `strictMcpConfig: true`. `settingSources: []` does not
reach account-level MCP, and without it the claude.ai connectors join every
lane.

**A rejection that cannot be repaired must say so.** "Call ask_user, then call
write_itinerary again" is an instruction to loop when `ask_user` will not
re-put a recorded question. Name the repair, or say to stop and what the person
has to do — never leave the model a retry that cannot work.

**An identity fixed by the caller is not read off the payload.** `write_itinerary`
takes `tripId` and refuses a payload that disagrees. It used to trust
`payload.trip.trip_id` while `ask_user` and `readBack` used the caller's, and a
one-character divergence stranded every elicited answer.

## Testing

- L4 and the key builders get real unit tests — they are deterministic. **The longest-laundry-free-run calculation crossing leg boundaries is the one to write first.** The France fixture has a 20-day run spanning four legs; use it.
- Tool handlers get tests with hand-built payloads, including rejection paths. Those messages are load-bearing.
- Stages don't get unit tests. Run them against `fixtures/` and read the actual cost numbers.

## Acceptance fixtures

`fixtures/trip-learn-french-and-ski.txt` is primary. It exercises six activity types, three climate bands, `sequential_bases`, supplied equipment on three legs, a work block with a seven-hour offset, and a laundry-free run crossing four leg boundaries.

`fixtures/trip-to-plan.json` (Mount Baker) is secondary, kept for scope detection only. It must produce BOTH a flag naming glacier travel AND a full plan, with technical gear recommended as rent rather than buy.

Run it from **`fixtures/trip-mount-baker.txt`**, the prose version. Its text is drawn from the JSON's `description`, leg `conditions` and day `notes` and adds nothing; `fixtures/trip-to-plan.json` is now the criteria record beside it, kept for `expected_agent_behaviour` and for the parsed legs and days that show what a correct extraction looks like. The JSON itself is not runnable — pre-parsed where L1 wants prose, and v1-shaped enough to fail `itinerarySchema` in about eight places.

Neither file carries a `traveller` block, so nationality, residence and plug standard have to come from the traveller at run time. That is the fixture being thin, not the schema being wrong.

`fixtures/trip-kilimanjaro.txt` is the third, and it is the one that breaks the model rather than exercising it. Fourteen days, an eight-day portered trek, five climate zones, a summit day spanning -20C to warm and humid, and a safari on the end. Read the findings in `RUN-NOTES.md` before planning work against it.

Two things it must get right, because they are the questions the traveller actually asked: what the outfitter **provides** must be netted and never appear as a gap, and what the outfitter **rents** must come back as `rent` rather than `buy` — single-leg use is exactly the case the rule exists for. It must **not** raise a scope flag: the route needs no technical skill, and owning nothing rated for -20C is a gear gap, not a competence one. Flagging it would be the over-correction the boundary rule warns about.

The two-bag problem is the part the data model cannot currently express. Do not widen anything to accommodate it without deciding the model change first.

## When adding a stage or tool

1. Type it in `src/types.ts` first
2. Add the key builder to `src/store/keys.ts`
3. Write the tool with validation before writing the prompt
4. Scope it so a stage cannot reach a tool outside its lane
