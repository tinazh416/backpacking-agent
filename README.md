# Solo Travel Agent

*Working title. The package, the repository and every identifier still say
`backpacking-agent`, deliberately — renaming happens once, later.*

[![Demo: planning a ski and language-school trip in the French Alps (click to play the 1-minute video)](docs/media/demo-preview.png)](docs/media/demo.mp4)

*▶ Click the image to watch the 1-minute demo.*

**It plans and monitors the logistics of a trip you have already decided on.**
It does not book anything, recommend places, or help you choose where to go.
The destination, the dates and the purpose are inputs.

**Packing is the first capability, not the definition.** It is first because it
has to be right before departure, and because it exercises everything a later
capability will need: research carrying a confidence and an as-of, a vocabulary
shared between what a day needs and what you own, arithmetic kept out of the
model, and a loop that re-plans when an answer invalidates something upstream.

The trips are long stays: living out of one bag for weeks or months, actually
living somewhere rather than visiting. Meeting people, learning the language,
studying or working. Hiking or skiing is sometimes part of it, not the point.

**This is not a hiking planner**, and that distinction drives most of the
requirements. A terrain model gives you elevation, shells and layers. It has no
concept of a garment you can take a video call in, or one you can wear to a
family Christmas, or the fact that neither can be improvised abroad in the right
size. Those are the requirements people actually notice missing, and they are
why `professional`, `professional_remote` and `social_evening` are activity
types alongside `ski_resort_day`.

The system researches conditions and logistics itself, derives quantities from
arithmetic rather than judgment, matches them against what you already own, and
then argues with you about the result.

The spec was written before any code existed.

## Six stages

Five in the pipeline, plus a loop around it.

| | Does | Model or code |
|---|---|---|
| **L1** | trip prose → legs and days | model — one constrained call plus elicitation |
| **L2.0** | conditions research, one call per leg | model — parallel `query()`, web access |
| **L2.1** | logistics: laundry, inclusions, rental, retail | model — same, and the only stage that can confirm laundry |
| **L3** | day-by-day capability profile, net of what a leg supplies | model — one call, strict schema, no wardrobe access |
| **L4** | laundry-free runs, quantities, the wardrobe join, dispositions, weights | **code** — pure functions, no model, no network |
| **L5** | conversation over the finished plan | model — rationed questions, records decisions |
| **L6** | re-plan: what did that correction invalidate? | model decides *what changed*; **code** decides how far it reaches |

L4 is deliberately model-free. Quantities are arithmetic and matching is a join,
and both have to be right every time. If L4 ever seems to need a model, the
attribute vocabulary is too loose — that is what to fix.

## Two things it actually did

**Research collapsed the plan.** Before L2 ran, every leg's laundry was
unconfirmed and the longest laundry-free run was 42 days across all six legs —
which put the plan 10.5 kg over a 12 kg bag. Research and one confirmation later:

| | before | after |
|---|---|---|
| laundry-free run | 14 days, 2 legs | **8 days, 1 leg** |
| projected packed | 12,780 g | **11,080 g** |
| against 12,000 g | 780 g **over** | **920 g under** |

Nothing was cut. The numbers moved because the evidence did.

**A volunteered purchase closed a gap through a re-plan.** One reply carrying an
answer, a purchase and an unrelated worry: `insulated_waterproof_gloves` went
from `buy_before` to matched, the gap list from 13 to 12, and the worry — which
maps to no decision target — was recorded as an open question rather than
dropped. The profile was untouched throughout, because acquiring something
changes what you own and not what the day demands.

## Running it

Node 24. `claude login` first — the Agent SDK spawns a Claude Code subprocess,
and without a session the stages fail quietly. `SETUP.md` has the rest.

    npm run interactive fixtures/trip-learn-french-and-ski.txt

L1 and L5 ask questions at the terminal. Without a TTY every question defers and
L1 stops rather than guessing at bag capacity, which is intended. State is
persisted after every stage, so a rerun does not re-pay for research:

    npm run resume <tripId>              # L3 → L4 → L5 → L6 off stored research
    npm run resume <tripId> --l4-only    # just the arithmetic and the conversation

    npm test          # 160 tests
    npm run typecheck

A full run on the France fixture costs roughly $20, most of it L2's twelve
research calls. `npm run resume` is a couple of dollars.

### In a browser

    npm run web       # http://127.0.0.1:3000

Paste or upload a trip description, start a run, answer L1's and L5's questions
on the page, and read the plan. It is the same pipeline: the run is a background
job in the server process, keyed by trip id, with a web `Asker` in place of the
terminal one. The stages do not know the difference.

The page polls trip state and holds nothing itself, so a refresh mid-run, or
opening the trip in another tab, shows the same stage and the same pending
question. The plan is `renderPlan`'s text, unchanged — what the browser shows,
what the CLI prints and what L5 reads are one string.

What it does not survive is the server stopping. The run is in that process, so
it stops too, and the page says "interrupted" rather than showing a spinner.
The itinerary and research already written are kept, and `npm run resume` picks
up from them.

No auth, no settings, one user. `npm run web` binds 127.0.0.1 because anyone
who can reach it can start a run, and a run spends money. The deployable
configuration cannot bind loopback and still be reachable, so it moves that
guard to the routes that spend — see Deploying the viewer. It runs under webpack
(`--webpack`), not Turbopack: the pipeline imports `./x.js` for `./x.ts`, and
only webpack can be told to resolve that.

## Deploying

Two deployments from this one repository, and they are different products. Run
either alone, or both at once from the same Git push — they share no state and
neither can affect the other.

|  | **Viewer** | **Interactive** |
|---|---|---|
| For | a link you send people who want to look | invited people planning their own trip |
| Can | serve plans you have already produced | that, plus start a run behind an invite code |
| Cannot | start anything, call a model, or write | run two things at once, or exceed its budget |
| Model credentials | **none** | an API key |
| Writable storage | none | a volume |
| Cost of being wrong | nothing to spend | real money |

The viewer is the one that is already live. Nothing in the interactive service
changes it: they are separate services with separate environments, and the
viewer's refusals (`READ_ONLY=1`) do not depend on anything the other does.

### Viewer

Serves plans that already exist. It **cannot start a run**, and carries **no
model credentials** — there is nothing in it to call a model with.

    docker build -t solo-travel-agent .
    docker run --rm -p 3000:3000 solo-travel-agent

Then http://127.0.0.1:3000. On Railway, a Git push builds the same Dockerfile.

| | Value | If you get it wrong |
|---|---|---|
| `READ_ONLY` | `1` | Unset, a stranger can start a run — but with no API key it fails rather than spends. Set it anyway. |
| `STATE_DIR` | `state` | The plans are at the image's WORKDIR; a wrong path serves an empty catalogue silently. |
| `PORT` | injected by the host | `next start` reads it; 3000 is the fallback. |
| `ANTHROPIC_API_KEY` | **absent** | It is needed to *produce* a plan, never to serve one. |

Plans are baked into the image at build time, so **new trips need a rebuild**.
That is the intended shape: the agent runs on your machine, and deploying is
how its output ships. `state/` is gitignored except for explicit negations, so
shipping a plan is a deliberate act — add `!state/trip-whatever.json`.

### Interactive

Everything the viewer does, plus: invited people submit a trip and get a plan.

It needs an API key, a writable volume, and `READ_ONLY` off. Those three are
exactly what the viewer deliberately does not have, which is why this is a
second service rather than a setting on the first.

| | Value | If you get it wrong |
|---|---|---|
| `ANTHROPIC_API_KEY` | a key used for nothing else | Absent: every run fails at L1 having spent nothing. Shared with something else: you cannot revoke it independently. |
| `READ_ONLY` | unset | Set, every run is refused with a 403 and the service is just a second viewer. |
| `CONTROL_DIR` | `/data/control` | **This is the switch.** Unset, there are no codes, no queue and no cap, and anyone who finds the URL can spend your money. |
| `STATE_DIR` | `/data/trips` | Must be on the volume, or every visitor trip is lost on restart. Must differ from `PUBLISHED_DIR`. |
| `PUBLISHED_DIR` | `state` | The baked plans. If it equals `STATE_DIR`, visitor trips appear in the public catalogue. |
| `DEMO_BUDGET_USD` | `60` | The whole budget, ever. Too high and a bug costs more than you meant. |
| `RUN_BUDGET_USD` | `20` | What one run may spend, and what is reserved. Too low and plans come out truncated; too high and fewer runs fit. |
| `MAX_LEGS` / `MAX_DAYS` | `4` / `16` | The size of trip it will plan, stated on the form. Larger means more research calls per run. |
| `PORT` | injected by the host | As above. |

**One replica, and it is enforced.** The run slot, the codes and the spend
ledger are state in one process behind a JSON file. A second instance refuses
to serve and says so rather than running wrong.

#### The volume

One volume mounted at `/data`, holding two directories the container creates on
first write:

    /data/trips     visitor trip state, one JSON file per trip
    /data/control   control.json: hashed codes, the queue, the spend ledger

Nothing else belongs there. The published plans stay in the image.

#### What a visitor gets

One code, one run. A second visitor sees their place in a queue, not a parallel
run. A run nobody answers for ten minutes **parks**: it gives up the queue slot
and its budget reservation, keeps its state and its question, and carries on
from where it stopped when the answer arrives. The page is resumable by its URL
throughout. Past sixty minutes a run is abandoned regardless, and past the
budget runs refuse and say the demo budget is spent.

A plan the budget cut short says so, at the top, in red. A truncated run and a
finished one are otherwise indistinguishable from the outside.

#### Codes

Minted from the command line against the same `CONTROL_DIR` the service reads:

```bash
CONTROL_DIR=./control npm run codes -- mint 5 --label friends
CONTROL_DIR=./control npm run codes -- list
```

The plaintext is printed **once** and never stored — only a SHA-256 goes in the
file, so a leaked volume yields no working codes and there is no way to recover
a code you lost. Mint another.

`list` shows which codes are unused, claimed or spent, what the runs have cost,
and how many runs the remaining budget covers.

## File layout

    Dockerfile          the viewer image: builds the app, bakes state in
    .dockerignore       note: state/ is NOT excluded here, deliberately
    src/
      types.ts            every closed vocabulary and record shape. Authoritative.
      schemas.ts          Zod for every model-produced payload. Shape only.
      prompts.ts          loads src/prompts/*.md at startup
      orchestrator.ts     L1 → L2 → L3 → L4 → L5, then L6 around all of it
      asker.ts            puts a question to the terminal; defers with no TTY
      store/
        keys.ts           key builders, and classify() — the lifecycle of a key
        store.ts          one JSON file per trip; refuses lifecycle violations
      tools/
        handlers.ts       every tool handler and its validation
      stages/             l1 l2 l3 l4 l5 l6 — one file each
      l2/pool.ts          bounded fan-out: concurrency, budget, spawn depth
      l4/
        laundry.ts        laundry resolution and the dry-run calculations
        sizing.ts         wears between washes, replaceability fallbacks
        match.ts          demand, quantities, the wardrobe join, dispositions
        inventory.ts      applies inventory decisions over wardrobe.json
        decisions.ts      reads the resolves union; the only place it narrows
        weight.ts         carried, projected, peak daily carry
        l5/render.ts      the plan as terminal text
        l6/
          invalidate.ts   what a change reaches, and what may be dropped
          runner.ts       the callback L6 re-runs stages through
      prompts/            l1-extract, l2-attire, l2-logistics, l3-profile,
                          l5-iterate, l6-replan
      web/
        asker.ts          the Asker for a browser: pending in state, resolved on post
        run-state.ts      the RUN record — stage, status, pending question
        jobs.ts           runs keyed by trip id, and the view the page polls
    app/                  the Next.js app: start a run, answer, read the plan
      api/trips/          start and list; per trip, the polled view and the answer
    scripts/
      run-interactive.ts  the pipeline, end to end
      resume.ts           the refresh path: L3–L6 off stored research
    tests/                laundry, sizing, invalidate, inventory, contingency,
                          web-run
    specs/
      spec-v1.1.md        the spec
      spec-v2.md          deferred scope
      wardrobe.json       what the traveller owns, and which slots each item answers
      trip-itineraries.md five past trips the vocabularies were derived from
    fixtures/
      trip-learn-french-and-ski.txt   primary — the only one ever run
      trip-kilimanjaro.txt            the one that breaks the model
      trip-mount-baker.txt            Mount Baker — scope detection
      trip-to-plan.json               its acceptance criteria, not runnable itself

## Invariants

From `CLAUDE.md`, which exists because these are easy to violate while writing
plausible-looking code.

- **`activity_type` is a list, never one value.** A weekday on a study exchange
  is `["study","city"]` and often carries `social_evening`.
- **The vocabularies are not invented.** They come from six real trips. Adding a
  value should mean a real leg needed it, not that the taxonomy looked gappy.
- **Netting comes before requirements.** What a leg supplies is subtracted
  before L3 generates anything. This is the one rule whose violation produces a
  *wrong* answer rather than a missing one.
- **Quantities are arithmetic, never judgment.** From the longest laundry-free
  run across leg boundaries, plus a buffer. Never from trip length, never from a
  model. A prompt that asks for a count is a bug.
- **`possible` is not `occasional`**, and L1 may write only `possible` or `none`
  — confirming a machine exists is a finding, and findings are L2.1's.
- **L3 is wardrobe-agnostic.** Slots name a function, never a product, never a
  count. It has no wardrobe tool, so it cannot look.
- **L4 never calls a model.**
- **Six stages, no subagents.** L5 is the only stage that may spawn; L6
  re-invokes existing entrypoints.
- **Never trust a call's final message about what it wrote.** Re-read the store.

## Rules L4 enforces in code

Read from `src/l4/`, in the order they apply.

**Sourcing dispositions** (`match.ts`), first match wins:

1. A `gap_disposition` decision — the traveller's own call, outranking everything below.
2. A `slot_assignment` of `null` → `accept_risk`; they decided it stays unfilled.
3. `replaceable_locally: "no"` → `buy_before`, regardless of cost or weight.
4. `rentable_locally: "easy"` **and needed on one leg only** → `rent`.
5. `replaceable_locally: "easy"` → `buy_en_route`, with a sourcing window.
6. Otherwise → `buy_before`.

**The join** (`match.ts`): candidates score by position in an item's `satisfies`
list, threshold `0.5`. An item already committed to one slot cannot answer
another at full quantity — one shirt is one shirt. Slots marked `not_carried`
(a desk, call-grade wifi) never become gaps; they go to an accommodation list.

**Quantities** (`sizing.ts`, `match.ts`): `ceil(days needing it inside its own
dry run / wears between washes) + 1`. Floored at one for anything the profile
asks for at all. The run is per slot, not per trip.

**Escalation** (`match.ts`): a shortfall on an `A`-tier item or a `required`
capability is recorded as an escalation rather than quietly absorbed.

**Weight** (`weight.ts`): capacity is checked against **projected** weight —
what is owned plus everything the gap list says to acquire — not against what is
already in the bag. Gap items with no comparable owned item are counted and
reported rather than given an invented weight.

Two rules are stated in `CLAUDE.md` and **not** enforced here.

`contingency` is declared on two slots and read by nothing: no rule cuts for
weight, so it is vacuously satisfied rather than implemented.
`tests/contingency.test.ts` is a tripwire for exactly that. It asserts the
behaviour the rule implies — over capacity the overage is stated, every
contingency slot holds full quantity, every contingency item stays assigned, its
weight is still counted, and nothing downgrades its necessity because it
probably will not be needed. It passes vacuously today and starts failing the
moment weight-based cutting is added without exempting contingency first.
Checked by injecting a naive trim: three tests fail with `first_aid_kit was
dropped from the requirements`.

`conflicts_with` is recorded on research findings and surfaced for laundry only;
other contradictions are stored but nothing acts on them.

## Access paths

There are two, and they are not interchangeable.

**The model goes through MCP tools**, scoped per stage and validated on the way
in. Each stage builds its own server and passes an explicit `allowedTools`:

| Stage | Tools |
|---|---|
| L1 | `ask_user`, `write_itinerary` |
| L2.0 / L2.1 | `WebSearch`, `WebFetch`, `write_research` |
| L3 | `read_itinerary`, `read_research`, `write_profile` |
| L4 | *(none — it calls no model)* |
| L5 | `read_plan`, `read_wardrobe`, `ask_user`, `classify_statement`, `record_open_statement`, `record_decision` |
| L6 | `read_state_summary`, `classify_topic`, `replan` |

The absences are the enforcement. L3 cannot see the wardrobe because there is no
tool for it. L2 cannot spawn because `Task` is not in the list, which is what
"spawn depth 0" means in practice.

Validation is layered: Zod checks shape, and the handler checks everything that
needs to know the trip — day coverage, leg contiguity, whether a finding names a
leg L1 never declared, whether a profile asks for equipment the leg supplies. A
handler error is returned to the model as a tool result, so the error text is
written as a repair instruction.

**The orchestrator uses the store directly.** It reads and writes keys, flushes
after each stage, and hands stages what they need. The store refuses lifecycle
violations from either path: write-once keys cannot be rewritten, append-only
keys cannot be overwritten.

`allowedTools` is the only place the lanes are written down. There used to be a
`registry.ts` describing them in parallel; nothing referenced it, it drifted
within a few stages, and it was deleted. A second source of truth for a boundary
is worse than none — it reads as authoritative and is not.

## Research regimes

Every finding carries `source`, `as_of` and a per-day `confidence`.

`climatology` is what a place is usually like. `forecast` is what it will be
like, and only exists inside forecast range. The distinction changes what L3
does with it: climatology supports wider optionality, a forecast lets the plan
commit. Mislabelling one as the other makes the plan commit on a guess, so
`write_research` rejects a `forecast` label on a leg more than 14 days after its
`as_of` and tells the caller to mark it climatology and lower confidence
instead.

The France trip is 74 days out, so every one of its 331 findings came back
`climatology`, correctly, and enforced rather than trusted.

`as_of` is why research is **append-only**. Re-running research adds a record
under a later date; it never overwrites one, so the prior finding stays readable
and you can see what changed and when. That is also why the refresh path exists:
near departure, re-run L2 alone against existing state and let L3–L5 recompute
off fresh research without re-parsing or re-asking anything. `npm run resume` is
that path, and it earned its place the first time L3 hit a session limit after
L2 had already spent $15.

A re-plan deliberately cannot re-run research. Appending under a new `as_of` is
a refresh, not something a correction does silently.

## Decision targets

A decision has two halves: prose for the person, and `resolves` for the
arithmetic. Without `resolves` it is inert — the traveller watches it be
acknowledged and nothing changes.

| `target` | Settles | Overrides | Reaches |
|---|---|---|---|
| `leg_field` | a fact about a leg (`laundry_access`) | research on the same field | quantities → L4, L5 |
| `gap_disposition` | what to do about a short capability | the sourcing rules, **including no-substitute** | sourcing → L4, L5 |
| `slot_assignment` | which owned item answers a slot, or `null` for unfilled | the match scoring | sourcing → L4, L5 |
| `inventory_update` | what the traveller owns changed | **`specs/wardrobe.json`** | sourcing → L4, L5 |

None of them reach L3, because none of them changes what a day demands. Every
one outranks what L4 would otherwise conclude — a person who phoned the
accommodation, or has decided to rent, or knows what is in their own cupboard,
knows something the rules do not.

An `acquired` item the wardrobe has never heard of must carry `attributes`
including `satisfies`, or the handler refuses it: with no weight it vanishes
from the capacity check, with no slots it answers no requirement. A statement
that maps to no target at all becomes a `QUESTION#*` with `status: "open"` —
because classifying something, finding no home for it and moving on is the same
loss as never looking, with a step in front that resembles diligence.

## What live runs taught

Every one of these was found by running the thing, not by reading it. They are
written up in full in `RUN-NOTES.md`.

- **`boots` never matched `ski boots`.** Netting was string equality against a
  free-text list, so ski boots survived into the requirements for three
  all-inclusive weeks — the exact failure netting exists to prevent, arriving
  through netting itself. Fixed by closing the slot vocabulary.
- **`everyday_socks` came back at quantity zero** while the profile asked for
  them on twenty days. Quantities were sized off the trip's single longest dry
  run, so anything not needed inside that window scored nothing.
- **A 22 kg plan reported 1.3 kg of spare room.** Capacity was checked against
  owned weight only, ignoring the 117 units the gap list asked for.
- **The plan recommended buying a video-call connection.** None of the five
  dispositions apply to wifi.
- **L5 asked the same question twice** under two different ids, because the
  never-re-ask guard keyed on the identifier rather than the question.
- **A confirmed washing machine regenerated the whole profile for $3.17**, right
  after L6 had reasoned correctly that it should not. Blast radius was a
  property of the branch instead of the finding.
- **Decisions did not replay into L4** despite the spec saying they must. Three
  were on file and none was actionable, because a decision was free text.
- **Two contradictory laundry findings were settled by array order.**

## Open decisions

Numbers and thresholds that are in the code, doing work, and not validated by
anything. Most are `spec-v1.1.md` §16.

| | Currently | Where |
|---|---|---|
| Buffer on the laundry-free run | `+1` | `l4/sizing.ts` |
| Match score cutoff | `0.5` | `l4/match.ts` |
| Wears between washes, per slot | 1–7 by hand | `l4/sizing.ts` |
| Question budget per session | `6` | `stages/l5.ts` |
| Research fan-out concurrency | `3` | `stages/l2.ts` |
| Per-call and total research budget | `$2` / `$18` | `stages/l2.ts` |
| Forecast-range horizon | 14 days | `tools/handlers.ts` |

Also unresolved: whether `equipment_provided_on_site` should be asserted by the
user in L1 or researched by L2.1 (currently both, with conflicts recorded), and
whether one garment can genuinely satisfy both `professional_remote` and
`professional` — L4 should test that rather than assume it, but the attribute
vocabulary cannot yet tell upper-body presentability from a full outfit.

## What is not built

- **The two-bag problem.** `fixtures/trip-kilimanjaro.txt` has a portered 15 kg
  duffel you cannot reach between camps and a daypack you carry all day. The
  model has one `daily_load` per leg and one `bag_capacity_grams` per trip, so
  "the altitude medication goes in the daypack, not the duffel" cannot be
  expressed at all. Written up in `RUN-NOTES.md`; needs a model change, not an
  enum.
- **Two of the three fixtures have never been run.** Only the France trip has.
  Kilimanjaro and Mount Baker are both prose now (`trip-kilimanjaro.txt`,
  `trip-mount-baker.txt`) and could be run tomorrow. `trip-to-plan.json` is kept
  beside Mount Baker as the criteria record — its `expected_agent_behaviour` and
  its parsed legs and days — and is not itself runnable: pre-parsed where the
  entrypoint wants prose, and v1-shaped where the model moved on.
- **L6 runs one pass.** `MAX_PASSES` is declared and never enforced; the loop
  reacts to one round of answers and stops rather than iterating to a stop
  condition.
- **`sourcing_window` is a single leg**, while rentals are per-centre. Booking a
  helmet at one resort does not cover the next two.
- **Everything in `specs/spec-v2.md`** — reconciliation, post-trip logging,
  constrained optimisation, any UI, deployment. All of it needs trip history
  that does not exist yet.
- **No CI.** Tests and typecheck are run by hand.

## Data layer

A warehouse underneath the agent, built from three Kaggle files. It reads trip
state and never writes to `state/`; no stage of L1 to L6 knows it exists, and
nothing in it calls a model.

### Step 1: getting the data in place

**Concept: data provenance.** Before any loading, record where each file came
from, under what license, and its exact bytes (sha256). Every later number can
then be traced back to a file you can identify.

- The two archives are unzipped into `data/raw/kaggle/resorts/` and
  `data/raw/kaggle/snowfall/`. The archives themselves are kept in
  `data/raw/kaggle/_zips/` so their hashes stay checkable.
- `data/raw/` and `data/warehouse/` are gitignored. The daily snowfall source
  has no known license, so neither the files nor anything derived from them is
  committed.
- `data/SOURCES.md` is the committed record: URL, author, license, download
  date and hashes, plus the quirks found on first inspection.

### Step 2: extract and load (bronze)

**Concept: ELT.** Load first, transform later, inside the warehouse. The raw
copy is kept exactly as it arrived, so every cleaning rule written later can be
re-run, changed, and checked against the original.

    npm run data:load

- The warehouse is one DuckDB file, `data/warehouse/snow.duckdb`
  (`@duckdb/node-api`).
- One loader per source in `src/data/load/` (`resorts.ts`, `snow-cover.ts`,
  `snowfall.ts`). Each writes to a `bronze.*` table where **every column is
  text** and every value is exactly what was between the commas: `"8 cm"`,
  `"2-Jan-17"`, `"Me?ribel"`, `"Unknown"`, `"1689 cm"` all arrive as written.
- Each row also gets load metadata: `source_file`, `file_sha256`,
  `row_number`, `loaded_at`, and `field_count` and `extra_fields`, so a row
  with too few or too many fields is still stored rather than fixed. (None of
  the current files has one.)
- The loaders do only two things to the bytes, and both are decoding: they
  read each file in its declared encoding, and they drop a UTF-8 byte-order
  mark. Bare-CR line endings are treated as line endings. They also check the
  header, so a renamed or reordered column stops the load with a message
  instead of filling the wrong column.
- **Idempotent.** `bronze._load_log` records each file's sha256, and a hash
  already there is skipped. A file and its log row are written in one
  transaction. `tests/data-load.test.ts` checks that loading twice leaves
  every table identical, using small synthetic files with the same quirks.

### Step 3: transform (silver and gold)

**Concepts: warehousing, star schema, data quality, quarantine.**

    npm run data:transform

The dbt pattern without dbt. Models are plain SQL files run in filename
order: `sql/seeds/*.csv` (small committed reference tables), then
`sql/silver/`, then `sql/gold/`. A test is a query in `sql/tests/` that returns
the rows breaking it, and the run fails if any test returns a row. Every run
rebuilds silver and gold from bronze (a full refresh), so the result depends
only on bronze and the SQL. Silver and gold tables are also written as Parquet
under `data/warehouse/silver/` and `data/warehouse/gold/`.

**Silver** holds typed, cleaned tables. **Gold** is the star schema the
agent, the MCP server and the pages read. Each table's grain (what one row
means) is a comment at the top of its SQL file:

| Gold table | One row per |
|---|---|
| `fact_snowfall_daily` | resort per reported day |
| `fact_snow_cover_monthly` | grid cell per month |
| `dim_resort` | resort (`original_name` as published, `resort_name` repaired) |
| `dim_date` | date, with `ski_season` (a season starts 1 July: "2016-17") |
| `resort_snow_cover_monthly` | resort per month (dim_resort joined to snow cover) |
| `quarantine`, `data_quality_summary`, `load_log` | quality and provenance records |

**Quarantine.** A row or value that fails a rule goes to `silver.quarantine`
with the rule, `source_file` and `row_number`, so it can be found in its file.
The transform keeps going. Each entry records one of three actions:

- `row_excluded`: the row is not in silver.
- `value_nulled`: the row is kept and that one value becomes NULL.
- `flagged`: everything is kept, and the row is marked suspect.

| Rule | What it does | Real rows |
|---|---|---|
| `base_depth_out_of_range` | base depth over 600 cm is nulled, but that day's new snow is kept. Catches Jackson Hole 2009-02-14 = 1689 cm | 1 |
| `zero_base_before_season_start` | a 0 cm base before the season's first non-zero base means "not reporting yet", so it becomes NULL. A 0 later in the season is kept | 60 |
| `disguised_missing_season` | `"Unknown"` season becomes NULL | 27 |
| `disguised_missing_price` | price `0` becomes NULL | 9 |
| `resort_cell_without_snow_cover` | the resort's grid cell has no snow in any month, so its coordinates are suspect (`dim_resort.location_suspect`) | 22 |
| unparseable dates, measures, coordinates; snow cover off-grid or over 100% | row excluded | 0 |

**Rules about what the data does not say:**

- **"Season Snowfall Total" is really a calendar-year running total**, and is
  renamed `calendar_ytd_snowfall_cm`. `sql/tests/calendar_ytd_matches_daily_sum.sql`
  proves it: on all 2,356 real rows it equals the cumulative sum of daily new
  snow within the calendar year. Because the sum matches, the days missing
  from the files really had no new snow.
- **Missing snowfall days stay missing.** The fact table has no row for an
  unreported day, and base depth is never filled with 0.
- **A missing month in snow cover counts as 0%.** `snow.csv` leaves out a
  month when a cell had no snow. Gold fills it with `snow_cover_pct = 0` and
  `cover_basis = 'absent_treated_as_zero'`, so a filled zero can always be told
  apart from a reported one. Resort cells that never appear in `snow.csv` get
  twelve such zeros, plus the location flag above.
- **Grid cells.** `snow.csv` is a 0.25 degree grid with cell centres at .125,
  .375, .625 and .875. `grid_cell_id(lat, lon)` maps any point to the centre
  of its cell, and a centre maps to itself. That is why `dim_resort.grid_cell_id`
  joins exactly; a SQL test checks every resort gets twelve months.
- **Names.** Every `?` in `resorts.csv` marks a character lost before the file
  reached us. `resort_name` drops it (`Val Thorens (Les 3 Vallees)`). The
  accent cannot be recovered; `name_accent_lost` marks where one was.
- **Jackson Hole's coordinates in resorts.csv are in Oklahoma.** So are a
  handful of other US resorts' (Breckenridge in Texas, Heavenly near Los
  Angeles). The flag catches them; nothing moves them. It also flags a few
  small southern-hemisphere resorts that are probably just too small for the
  grid, which is why it is a flag and not an exclusion.
- **Snowfall files are tied to resorts** by a committed seed,
  `sql/seeds/snowfall_resort_xref.csv`, with the basis of each match written
  down. Whistler Blackcomb maps to the single "Whistler" entry by hand.

**Dataset cards.** `data/cards/<source>.md` are generated at the end of each
run, with the URL, license, download date, file hashes, rows loaded, rows
affected by each rule, and known issues. The unknown-license source is marked
local use only. The cards hold provenance and counts, not data.

### Step 4: connecting trips to the data

**Concepts: entity resolution and multi-source reconciliation.** Deciding
that two records from different systems describe the same real thing, and
then laying out what each source says about it without letting either
overwrite the other.

    npm run data:reconcile trip-learn-french-and-ski

Read-only on both sides. Trip state is opened with `TripStore(tripId,
'state', true)` and the warehouse with `READ_ONLY`.

**Which legs.** A ski leg is one with at least one `ski_resort_day` or
`ski_resort_day_beginner` day. The leg's name and location are not used to
decide this. Mount Baker has none: it is a mountaineering trip, so nothing is
matched, even though `resorts.csv` has a "Mt. Baker" ski area.

**Matching a leg to `dim_resort`** (`src/data/resolve/match-resort.ts`). Two
tiers, stopping at the first that answers:

1. **Exact.** The place in the leg's location (before the first comma,
   without brackets) equals a resort name as published or as repaired.
2. **Normalized.** Lowercase, accents and the source's `?` removed,
   punctuation dropped. Then a resort's whole name, or one named part of a
   combined area, must appear in the location as whole words.

If more than one resort fits, the leg is **unresolved** and every candidate
is listed. There is one exception: when exactly one candidate matched on its
whole name and the rest only on a part, the whole-name one wins. On the
French trip:

| Leg | Result |
|---|---|
| UCPA Val Thorens | **74 Val Thorens**. The file also lists Val Thorens inside the combined area 69 "La Tania-Val Thorens/Les Menuires/Meribel". 74 is the standalone entry, and the match records that reason. |
| UCPA Tignes Val Claret | **57 Tignes - Val d'Isere**. "Tignes" is one named part and no other resort has it. |
| UCPA Chamonix | **Unresolved.** Three ski areas carry "Chamonix" (78, 301, 303), and the trip does not say which one. |

There is no fuzzy matching: "Tellurid" matches nothing.

**Comparing research with the data** (`src/data/reconcile/`). Research
findings are prose, so `claims.ts` pulls out two kinds of number,
deterministically: elevations in metres and snow depths in cm. Each is tagged
`base` or `top` from a word in the same phrase ("2300m resort base", "terrain
to ~3200m"). A position word does not reach across "or" or "and". "Above base"
is not a base. A number with no position word is listed but not compared.
Snowfall amounts ("34 cm per week") are not depths and are skipped.

| Quantity | Dataset side | Agrees when |
|---|---|---|
| base elevation | `dim_resort.lowest_point_m` | within 150 m |
| top elevation | `dim_resort.highest_point_m` | within 150 m |
| base snow depth | `fact_snowfall_daily`, p10 to p90 for the leg's months, 2009 to 2017 | inside that range |

Every comparison keeps each research figure with its topic, `as_of`,
confidence and record key, next to the dataset value and the field it came
from. Older research is listed beside newer research, never replaced. When a
resort's location is suspect, a warning says the dataset values may be for
the wrong place.

What it found on the French trip: research puts the Val Thorens base at 2300m
and Tignes Val Claret at 2100m, while the dataset's lowest points are 1110m
and 1550m. Both top elevations agree. The dataset's "lowest point" is the
bottom of the whole lift-linked area, not the village. Neither source is
wrong, and the report shows both rather than choosing. The French resorts
have no daily snowfall file, so base snow depth has no dataset side.

`fixtures/trip-telluride-ski.txt` is a one-week February trip to Telluride,
the one resort that has both datasets. It has not been run through the
pipeline yet.

### Step 5: the MCP server

**Concept: serving gold data to AI without moving the raw files.** The client
model gets answers drawn from the warehouse and trip state through eight
read-only tools. It never sees a raw file, and nothing leaves this machine
except the answers it asks for.

    npm run mcp

`src/mcp/server.ts` uses the official MCP TypeScript SDK
(`@modelcontextprotocol/sdk` 1.32) over stdio. It is read-only by
construction: trips open with `TripStore(tripId, 'state', true)`, the
warehouse opens with DuckDB `READ_ONLY` once per call, and every tool is
annotated `readOnlyHint`. Opening the warehouse per call means
`npm run data:transform` can still run while a client has the server up.

| Tool | Returns |
|---|---|
| `list_trips` | trip ids, names, dates, ski legs, whether a plan exists |
| `get_itinerary(tripId)` | META, legs and days as L1 wrote them |
| `get_gaps(tripId)` | L4's gaps: disposition, reasoning, sourcing window, quantity `basis`, and any decision overriding them |
| `get_coverage(tripId, slot?, dayId?)` | per slot and day: matched / gap / provided_on_site, with the matched items. With `slot` or `dayId`: each cell's rationale, confidence and which stage wrote it |
| `get_research(tripId, legId?, topic?)` | findings with confidence and as_of, newest first, older records still listed. With neither filter, an index (a long trip's findings run to hundreds of KB) |
| `get_lineage(key)` | for a trip-state key, `written_by` and `written_at`; for `gold.<table>`, the SQL file that builds it and the tables it reads |
| `get_conditions(tripId, legId)` | the matched resort, dataset values, the leg's conditions research, and a verdict per comparison (`agree`, `disagree`, or `not_comparable` when research states a different quantity), side by side (step 4) |
| `get_data_quality(source?)` | dataset card, license, quarantine counts by rule, a few quarantined rows per rule |

**Errors are instructions.** Each says what was missing and where to find it
("tripId is missing. Call list_trips to see the trip ids."), never a stack.
Inputs are declared as optional strings that cannot fail to parse, and the
handler validates, for the reason CLAUDE.md gives under "Tool handler
conventions": the SDK rejects malformed input with a raw Zod dump before the
handler can say anything useful.

`get_coverage` and the coverage page (step 7) share one function,
`src/data/coverage.ts`, so they cannot disagree. It reads PROFILE, MATCH and
the legs, and recomputes nothing.

**Connecting it.** Paths resolve from the repository root, so the server works
whatever directory the client starts it in. Replace `/path/to/backpacking-agent`
with your checkout.

Claude Code:

    claude mcp add backpacking-data -- /path/to/backpacking-agent/node_modules/.bin/tsx /path/to/backpacking-agent/src/mcp/server.ts

Claude Desktop: add this to `~/Library/Application Support/Claude/claude_desktop_config.json`
and restart the app:

    {
      "mcpServers": {
        "backpacking-data": {
          "command": "/path/to/backpacking-agent/node_modules/.bin/tsx",
          "args": ["/path/to/backpacking-agent/src/mcp/server.ts"]
        }
      }
    }

Use the `tsx` binary directly, not `npm run mcp`. npm prints a banner to
stdout, and stdout is the protocol channel.

The pipeline's own stages never see this server: each passes
`strictMcpConfig: true` with an explicit `allowedTools`, so adding it to your
Claude Code or Desktop config does not widen any stage's lane.

`tests/mcp-server.test.ts` calls every tool through a real MCP client against
`state/trip-mount-baker.json` and `state/trip-learn-french-and-ski.json`,
using a warehouse built from synthetic Kaggle-shaped files. It checks every
error path for a plain message, checks the state files are byte-identical
afterwards, and starts the stdio server from another directory.

### Step 6: the ontology

**Concept: a semantic layer.** One shared vocabulary over the operational data
(trip state) and the analytical data (the warehouse), so a single question
can cross both: "which ski days need something I own nothing for" joins L1's
days, L3's needs and the wardrobe.

    npm run ontology:export trip-learn-french-and-ski
    npm run ontology:query trip-learn-french-and-ski

`ontology/travel.ttl` (Turtle, OWL) names:

- **Trip side:** Trip, Leg, Day, ProfileEntry, Item, ResearchFinding, and the
  closed vocabularies ActivityType, ClimateBand and CapabilitySlot, joined by
  `satisfies`.
- **Warehouse side:** Resort, GridCell, Observation (snow cover and
  snowfall), Source, QualityIssue and Comparison.

Each class and property's comment says where it comes from in
`src/types.ts`, the state file or a gold table.

**No new vocabulary.** The 14 activity types, 12 climate bands and 59
capability slots in `travel.ttl` are generated from `src/types.ts`
(`npm run ontology:vocab`). `tests/ontology.test.ts` fails if the file and the
code differ. It also fails if an export uses any class or property that
`travel.ttl` does not declare.

**Instances.** `ontology:export` writes one trip as triples to
`data/warehouse/rdf/<tripId>.ttl`, which is gitignored because it can carry
values from the unknown-license source. The trip includes its legs and days,
L3's needs, the wardrobe with the trip's inventory decisions applied, every
research finding, and each ski leg's resort, snow cover, snowfall,
comparisons and quality issues. Without a warehouse it exports the trip side
only.

**Competency questions** (`ontology/queries/*.rq`), run with oxigraph. Each
file carries its expected answer for the French trip in a comment, and a test
checks the query still returns it.

| Question | French trip answer |
|---|---|
| Which ski days need a capability nothing I own satisfies? | insulated waterproof gloves, snow eye protection and warm socks on all 17 ski days; swimwear on 2 |
| Which conditions facts for a leg come from a source with an unknown license? | none: the French resorts have no daily snowfall file, and the rest is CC BY |
| Which legs have research that does not line up with the dataset? | Val Thorens (village 2300m vs lowest lift 1110m) and Tignes (2100m vs 1550m), both `not_comparable`: different quantities, not a disagreement |
| Which resort did each ski leg resolve to? | Val Thorens to 74, Tignes to 57, Chamonix unresolved among 3 |
| Which research was superseded by a newer `as_of` and is still kept? | 17 to 31 older findings on every leg, because research is append-only (Val Thorens and Tignes include the September snow records the step 8 findings superseded) |

The MCP tool `get_ontology()` returns the classes, relationships,
attributes, vocabularies and the five questions, read from `travel.ttl` by
SPARQL.

### Step 7: 2D views

**Concept: drawing the data to show what is missing.** A chart that fills a
gap with a plausible line hides exactly what the reader needs to see. These
two pages draw absence as absence.

    npm run web    # then open /trips/<tripId>/coverage and /trips/<tripId>/conditions

Both are linked from the trip page. Both open the trip read-only, from the
same places the rest of the app looks (visitor state, then published state),
using the app's own trip-id check (`src/web/data-pages.ts`).

**`/trips/[tripId]/coverage`.** Rows are capability slots and columns are
days. The grid comes from `computeCoverage()` in `src/data/coverage.ts`, the
same function the MCP `get_coverage` tool calls, so the page and the tool
cannot disagree.

The page opens with **what the trip is missing**, from the same function:

- **What's in it:** every need with a gap ("nothing you own covers these"),
  then every need owned but short for the trip ("you own some, but not
  enough").
- **For each need:** how many days it falls on, split by leg, and L4's advice
  in plain words ("buy on the way, best in Chamonix").
- **Needs L4 gives no advice on** (the desk, call-grade wifi) say so rather
  than inventing any.

By default the grid shows only those rows; a toggle shows all of them. Leg
names span their days above the dates, and two legs at the same place get
their dates ("Annecy, 12-18 Dec"). Rows use the slot's plain label ("Warm
socks"); the vocabulary name (`warm_socks`) is in the cell details, and the
vocabulary itself is unchanged.

| Cell | Means |
|---|---|
| solid | matched: something you own covers it that day |
| hollow | gap: nothing you own covers it |
| hatched | provided on site by the leg (netted out before L3) |
| blank | not needed that day |

Clicking a cell shows the details:

- L3's rationale and the matched items;
- any shortfall for the whole trip ("1 short of 4"), with L4's
  recommendation;
- a low-confidence warning when L3 gave the need less than 0.6;
- which stage wrote the need (L1 for provided-on-site cells, L3 otherwise)
  and which wrote the match (L4), with their record keys and timestamps.

`get_coverage` returns the same summary as `missing_summary`, and
`tests/coverage-summary.test.ts` checks it against the grid's cells.

**`/trips/[tripId]/conditions`.** For each ski leg:

- **The resort match and its basis.** If the leg is unresolved, its
  candidates are listed and nothing is drawn. Any location-suspect warning is
  shown.
- **Monthly snow cover** for the resort's grid cell (2022), with the leg's
  months shaded. A month missing from `snow.csv` is drawn as a dashed empty
  box, not a zero bar, even though gold counts it as 0%.
- **Daily snowfall**, where the resort has it, for the leg's months in every
  season on file. New snow is drawn as bars and base depth as a line. The line
  joins only consecutive reported days, so it breaks wherever a day is not in
  the file and never interpolates. A quarantined or nulled base depth is a red
  × at the value the file gave, with the rule in its tooltip (the 1689 cm on
  14 February 2009 sits at the top of the scale). The unknown-license source
  is labelled local use only.
- **Research beside the data:** the step 4 comparison table, with
  disagreements highlighted. A row whose research measures something else
  (village elevation against the ski area's lowest lift) reads `not
  comparable`, with the two quantities named under it.

Charts are plain SVG rendered on the server. Hovering gives the value and its
source. `@duckdb/node-api` is in `serverExternalPackages` in
`next.config.ts`, because a native addon cannot be bundled.
`tests/data-pages.test.ts` renders the charts to static markup and checks the
gap and quarantine rules on a temporary Telluride trip.

### Step 8: snow data that changes the plan, shown in 3D

**Concept: closing the loop from warehouse to decision.** Until now, the data
layer only showed things. This step writes what the data says into the
agent's own research, so the planner acts on it, and then draws the result.

    npm run data:snow trip-learn-french-and-ski -- --write   # append findings (no model)
    npm run snow:replan trip-learn-french-and-ski -- --yes   # L3 to L5 re-plan (L3 calls a model)
    npm run render:3d trip-learn-french-and-ski              # JSON, then headless Blender render and .blend

**1. Snow findings** (`src/data/snow/`). For each ski leg, the snow line in
each of the leg's months:

| Method | When | Claim | Confidence |
|---|---|---|---|
| `base_depth` | the resort reports a median base depth above 0 for that month (2009 to 2017) | snow line at or below the lowest lift-served point | 0.7 |
| `cover_estimate` | otherwise, a reported snow-cover % for the resort's grid cell that month (2022) | line ≈ highest − cover% × (highest − lowest), clamped to the band | 0.3, labelled LOW CONFIDENCE |

Missing data means **no finding**: no resort match (Chamonix), a resort
flagged location-suspect, or a month missing from `snow.csv`. The 0% fill
from step 3 is for charts, not evidence of bare ground. The village
elevation is the one L1 wrote into the leg's location ("2300m"). If there is
none, nothing is said about the village.

The findings are written in L2's format, through L2's own `write_research`
checks:

- **Key and author:** `LEG#<leg>#RESEARCH#conditions:snow#<date>`, with
  `written_by: data:snow-exposure`.
- **Source:** `climatology`. The vocabulary is closed, and multi-season data
  is climatology.
- **Dataset name and file hash:** in a `[dataset: …]` tag at the start of the
  text (L3's tool shows the text, not the provenance) and in `provenance`.
- **Conflicts:** `conflicts_with` names web research that disagrees on the
  elevation band.

Research is append-only, so web research is never touched, and a second
write on the same day is refused.

When the village is above the snow line, the leg also gets an open question,
because no capability slot means grip on packed snow or ice. The closest,
`walking_shoes_cold_wet`, is footwear for wet pavement. The question records
that need instead of inventing a slot.

**2. The pipeline uses them.** L3 already reads every research record for a
leg, so it needed no change. `snow:replan` follows L6's own path with the
topic already named: `planInvalidation` → `applyInvalidation` →
`makeReplanRunner`. `conditions:snow` reaches L3, L4 and L5, where L5 only
rebuilds the plan text. Only L3 costs anything. The run records its spend in
TELEMETRY and writes before, after and diff files to
`data/warehouse/snow-replan/`. A change is credited to snow only if its
rationale cites the snow finding, because L3 varies from run to run.

**3. MCP tool `get_snow_exposure(tripId, legId)`.** Returns the snow line by
month with method and confidence, whether the village is above it, which
days are on snow, each day's coverage status, conflicts, and which findings
are on file. The writer, the tool and the 3D scene all use one function.

**4. The 3D model, on real terrain.**

    npm run terrain:fetch trip-learn-french-and-ski   # download tiles once (network, no key)
    npm run render:3d trip-learn-french-and-ski       # JSON, then headless Blender render and .blend

- **Terrain source.** AWS Terrain Tiles (Terrarium PNG, zoom 12, about 27 m
  per pixel; EU-DEM in the Alps). The tiles cover a 10 km × 10 km box
  around each matched resort's coordinates in `dim_resort`.
- **Where it's recorded.** Raw tiles are in `data/raw/terrain/`
  (gitignored), with URL, sha256, size and download time per tile in
  `manifest.json`. The source, tile ids, attribution and the checks made on
  download are in `data/SOURCES.md` and `data/cards/aws-terrain-tiles.md`.
- **Decoding.** `src/data/terrain/tiles.ts` decodes the heights in Node. The
  one transformation is bilinear resampling onto a 161 × 161 grid, 62.5 m
  apart. It also computes the contours.

**The scene JSON has two inputs, kept apart:** `get_snow_exposure`'s output
per leg, and the terrain per leg, which is either a height grid with
contours or `unavailable` with the reason. `build_scene.py` (Blender 5.3,
Workbench) draws:

- **the terrain mesh** at true horizontal scale, with heights exaggerated
  ×1.5 and labelled so, and faces above the leg's snow line shaded white;
- **contours:** the snow line (blue, dashed when estimated), the village
  level from the itinerary (orange), and the lowest and highest lift points
  (dark, dashed);
- **a pin at `dim_resort`'s coordinates**;
- **a strip of tiles in front of each leg:** one tile per capability the
  leg's ski days need, coloured gap, covered or provided on site, with the
  counts beneath. A leg with no terrain still gets its strip;
- **one headline:** what the trip is missing on its ski days. It is
  `summarizeCoverage` (the coverage page's summary) run over the coverage
  grid's cells for the ski days only, so the scene and that page cannot
  disagree. Quantities that are short and the open question about grip on
  ice are one smaller line under it;
- **a legend** for the three tile colours, the estimated snow line, and
  whichever contours and pins were actually drawn.

The legs stand in a row across the view. The camera is a perspective
three-quarter view from the south-east, placed where the geometry fills the
frame's width, and the frame's height is cropped to the content. All text is
fixed to the camera and sized in output pixels (nothing under 40 px in a
1920 px wide image). The per-level notes that do not read at that size are
in the conditions page's caption, from the same JSON.

Three things the data forced, all stated in the render and the caption
rather than worked around:

- **The village is a contour, not a point.** Tignes' coordinates in
  `resorts.csv` sit at 2,536 m on the ground, not at Val Claret's 2,100 m,
  because they geocode the combined ski area. Val Thorens' (2,315 m) do match
  its village.
- **The lift points are levels, not places.** `dim_resort` gives elevations
  only. Both lowest lift points lie below their 10 km box, and the caption
  says so instead of drawing them anywhere.
- **The French snow lines are below the whole area.** The estimates
  (1,118–1,550 m) are lower than any ground in either box, so all the terrain
  is white and no blue line appears. The caption states it.

**If terrain is unavailable** (no resort match, a suspect location, or tiles
not downloaded), that leg isn't drawn as terrain, and the page names it with
the reason. If no leg has terrain, the old schematic band is drawn and
labelled as such. Nothing is faked. The conditions page shows the render with
links to the scene JSON and the snow findings, and the required terrain
attribution.

**5. The interactive explorer.** The conditions page's main visual is a
three.js scene (`@react-three/fiber`, `@react-three/drei`) you can orbit; the
Blender render sits below it as the offline version. Nothing new is computed
for it and nothing is downloaded: it reuses the tiles already in
`data/raw/terrain/`.

- **Data.** `GET /api/trips/<id>/explorer` (`src/data/explorer.ts`) reads
  trip state, the warehouse and the tiles from disk on each request. Stops
  and needs are `computeCoverage`'s days and cells; snow lines are
  `get_snow_exposure`'s; heights and contours are `terrainFor()`'s, on a
  101 × 101 grid (one height every 100 m) instead of the render's 161 × 161.
- **What a leg draws** is decided on the server and said in words: real
  `terrain`; a `schematic` elevation band when a matched resort has no usable
  terrain, labelled "Schematic, not terrain" with the reason; `unmatched`
  (Chamonix) and `unavailable` draw nothing and show a card saying so.
- **Scene.** The surface is the height grid, exaggerated ×1.5 and labelled.
  It is white above the selected month's snow line, with the line as a
  contour, dashed when estimated. Village and lift levels are thinner
  contours. No trees, buildings, sky or image textures.
- **Timeline.** A slider with one stop per trip day, and play / pause. The
  camera flies to the resort of the day's leg and the month follows the day.
  A day that is not on a ski leg shows the leg's name and no terrain. The day
  is kept in `?day=`, so a refresh lands on the same one.
- **Markers.** One per day of a ski leg, in the app's status colours (the
  day's worst need); larger for a ski day. The itinerary does not say where
  on the mountain a day is spent, so markers stand in date order on a
  west-east line through the resort's coordinates, and the legend says that
  their place on the line is order, not location. Clicking one opens the
  day's needs: missing, short, covered and by what, provided on site, and
  the stage that wrote each.
- **Loading.** three.js is a dynamic import in a client component with
  `ssr: false`, so it loads only on this page and never renders on the server.
  Without WebGL the page says so and the slider and panel still work.

`node scripts/demo/explorer-check.mjs` drives it in a real browser against the
running app (slider, play, a marker click, orbit, reset, refresh) and saves
screenshots to `demo/explorer/`.

### Readiness: "Am I ready for this trip, and what do I still need?"

One function, `readinessFor()` in `src/data/readiness.ts`, answers it from
data that already exists. It uses no model, no stage and no new vocabulary:
dispositions are L4's and labels are `SLOT_DEFS`'. It returns:

- **the verdict and the number of open gaps;**
- **the buy list:** each missing capability with its plain label, the legs
  and days that need it, L4's disposition grouped as buy before you go / buy
  there / rent / decide, and the basis L4 recorded;
- **items owned but short for the trip;**
- **what's provided on site;**
- **unresolved items:** unmatched resorts, open questions, and research that
  disagrees with the data, one line each;
- **data caveats** from the dataset cards: source, license, dates and
  quarantined values;
- **a confidence note** listing which parts rest on low-confidence needs,
  stated-default quantities, or estimated snow lines.

Three outputs read that one object, so they can't disagree:

- **the trip page's "Ready to go?" panel,** linking to the coverage grid and
  the conditions page;
- **the checklist download,** `/api/trips/<id>/readiness?format=md` (with
  checkboxes) or `format=csv`;
- **the MCP tool `get_readiness(tripId)`.**

The MCP server also offers a prompt, **`trip-readiness`**, which Claude
Desktop lists as a ready-made question. It asks Claude to call
`get_readiness` first, and `get_conditions` or `get_data_quality` only where
the result flags uncertainty.

`tests/readiness.test.ts` checks that the panel, both exports and the tool
list the same items; that a fully covered trip says ready; that
low-confidence items are flagged; and that an unmatched resort appears only
as unresolved.

## Demo script

Connect the MCP server to Claude Desktop (see "Connecting it" above), open
the French trip in the app, and ask these three questions in order.

**1. "Am I ready for trip-learn-french-and-ski?"** Use the `trip-readiness`
prompt from the prompt menu.

*What it shows:* Claude calls `get_readiness` and answers from the data: not
ready, 9 things to get and 5 to top up.

- **Buy before you go:** insulated waterproof gloves.
- **Buy there, best in Chamonix:** a plug adapter, warm socks, ski goggles,
  a laptop bag and a quick-dry towel.
- **Decide:** a desk to work at, wifi good enough for video calls, and
  swimwear. L4 put these outside buy/rent, so the panel says so rather
  than inventing a shop.
- **Top up:** one more of underwear, thermal leggings, thermal top, top for
  video calls and evening layer.
- **The ski gear is provided on site:** skis, ski boots, ski poles, lift
  pass, ski helmet, meals. None of it appears as a gap, because netting
  removed it before the needs were worked out.

It should also say how sure it is:

- the towel rests on a low-confidence need;
- the Val Thorens and Tignes snow lines are estimates (0.3);
- Chamonix couldn't be matched to a resort, so that leg has no conditions
  data.

Show the same answer on the trip page panel, and download the Markdown
checklist.

**2. "How sure are you that I'll be walking on snow and ice in Val Thorens,
and what is that based on?"**

*What it shows:* Claude goes from the summary to the evidence, calling
`get_snow_exposure` and `get_conditions` for `L2-val-thorens-ucpa`:

- the snow line in November and December, estimated from 2022 snow cover, so
  low confidence;
- the 2,300 m village above it;
- the web research beside it, with base elevation marked not comparable
  (the 2,300 m village against the dataset's 1,110 m lowest lift point,
  which are different quantities);
- the open question it raised, because no capability slot covers grip on ice.

Open the conditions page to show the same data, and the 3D scene on real
terrain.

**3. "Where does that snow data come from, and can I share it?"**

*What it shows:* Claude calls `get_data_quality` and `get_lineage`.

- **Provenance and licenses:** where each number came from (Kaggle files with
  hashes and a download date), and the license difference between them: CC
  BY 4.0 versus an unknown license that is local use only.
- **What the quality rules caught:** Jackson Hole's 1,689 cm base depth,
  resorts geocoded to the wrong state, and disguised missing values.
- **Which SQL file built the table it used.**

This is the data-engineering half of the system (ELT, quarantine, dataset
cards) answering a question a traveller would actually ask.
