# Solo Travel Agent

*Working title. The package, the repository and every identifier still say
`backpacking-agent`, deliberately — renaming happens once, later.*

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
