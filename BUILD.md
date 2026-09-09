# Build brief — tonight

Read `specs/spec-v1.1.md` first. Build the forward flow: trip description in → research → attire profile → wardrobe join → gap list. Then, if L5 is working, close the loop with L6 (spec §8a).

**Not tonight:** reconciliation, post-trip logging, constrained optimisation, any UI, deployment. All of that is `spec-v2.md`.

## Method: skeleton first, then replace

Build all five pipeline stages **stubbed** in the first hour — L6 is not part of the skeleton, it has nothing to loop over yet — each returning hardcoded data, wired together, writing to state. Then replace stubs with real implementations.

This is the rule that decides whether tonight ends with something that runs. A working pipeline with fake research beats real research with no pipeline. At any point after hour one, the thing executes end to end.

## Files

| File | Role |
|---|---|
| `specs/spec-v1.1.md` | Requirements. Architecture §7, data model §9, rules §10, acceptance criteria §13. |
| `specs/spec-v2.md` | Deferred scope. Reference only — do not build from it. |
| `specs/wardrobe.json` | On-hand inventory. Input to L4. |
| `specs/trip-itineraries.md` | Past trips. Reference only — reconciliation is v2. |
| `fixtures/trip-learn-french-and-ski.txt` | The trip being planned. Primary fixture. |
| `state/` | Written by the system. Trip state after each layer. |

## Architecture — build exactly this

| Layer | Mechanism | Notes |
|---|---|---|
| L1 | Constrained call, JSON schema | Trip text → legs → days with activity_type, elevation_band, exposure |
| L2.0 | Parallel `query()`, one per leg | Attire research. Returns a day-indexed array |
| L2.1 | Parallel `query()`, one per leg | Logistics: laundry, storage, rental, what each leg supplies |
| L3 | Main agent, strict schema | Attire profile per day, from research only. No wardrobe |
| L4 | Deterministic code | Join profile capabilities against owned items. Quantity arithmetic |
| L5 | Main agent conversation | Iterate on gaps |
| L6 | Main agent loop around L1–L5 | Re-plan. Decides what a user's correction invalidated, re-runs only those stages. Not a stage in the pipeline — the thing that runs it |

**L1, L3 and L4 are not subagents.** L1 is extraction, L3 is synthesis needing both L2 branches in one context, L4 is a constraint-satisfaction join. Making them subagents costs money and reliability for nothing. That's a design decision, not a shortfall — say so.

## Build order — not pipeline order

L2 is first in the flow and last to build. A stubbed L2 blocks nothing downstream; a stubbed L1 poisons everything.

**Hour 1 — skeleton.** All five stages, hardcoded returns, wired, writing to `state/<tripId>.json`. Pipeline runs end to end on fake data.

**Then, in this order:**

1. **L1 real.** Everything downstream depends on its shape. Zod schema written before the prompt. Elicit rather than assume: `bag_capacity_grams`, `laundry_preference`, `rental_openness`.
2. **L4 real.** Pure code, no model, no network. Fastest real value per hour, and it carries acceptance criteria 1 and 2. Includes the longest-laundry-free-run calculation.
3. **L3 real.** One model call against a strict schema. Wardrobe-agnostic — slots describe function, never products, never counts.
4. **L5 real.** A conversation loop over the gap list.
5. **L2 real.** Expect not to finish. Research, fan-out, parallelism, budget caps, partial-failure handling — more than half the difficulty in the system.
6. **L6 real.** 30–45 minutes. No new tools: it reads state through the existing read tools, invalidates through the store, and calls the existing stage entrypoints. The work is the decision logic and the invalidation rules in spec §8a.

**L6's only hard gate is step 4, not step 5.** It needs a working L5 to have something to react to; it does not need real research, and it runs fine over stubbed L2. So if L2 is eating the night — and it will — L6 can be pulled ahead of it. That is a deliberate call to make out loud, not a drift: L2 real is the larger engineering result, L6 is what makes the system a loop rather than a pipeline. Do not start L6 before L5 works, in either order.

**If behind at any point:** leave the stub in and move on. Note what's stubbed in `RUN-NOTES.md`.

## What keeps this an agent

The layered structure is the outer shape. Agency lives in L2, L5 and L6.

**Inside each L2 call:** the model decides what to query, whether a finding warrants a follow-up, and when it has enough. Not scripted.

**In L5:** the user's answer determines what recomputes and what gets asked next.

**In L6:** the model works out *which* stages that answer invalidated. There is no lookup table from user responses to stage sets — the dependency graph is real, but the mapping from an arbitrary sentence into it is not enumerable.

**The test:** before running an L2 call, try to predict its exact sequence of searches. Before running L6 on a correction, try to predict which stages it will re-run. If you can, it's a script with a model inside it.

**How to describe it, once L6 exists:** *"It's an agent with a re-plan loop. It plans a trip, shows you the gaps, and when you push back it works out what your answer invalidates and recomputes only that. The pipeline inside the loop is deterministic where determinism is correct — extraction, and matching capabilities to what you own. The model decides what to research, what a correction touches, and what to ask you."*

Until L6 exists, drop the first sentence and the clause about corrections. The rest is true of L2 and L5 alone.

## Parallelism

- L2.0 and L2.1 run **in parallel**.
- Each fans out across legs **simultaneously** — all six at once, not one after another.
- Within a call, independent queries go in one batch.

**Rule:** if two calls don't depend on each other's results, issue them together.

**Must stay sequential:** L3 waits for both L2 branches. A follow-up prompted by a surprising finding can't be batched with the query that surprised it. `ask_user` is one at a time.

**Partial failure:** proceed with what returned, log what didn't. Never block a batch on one failure.

**Spawn control:** cap subagent depth, set a concurrency limit, set a budget ceiling. Without these one prompt becomes a tree.

## State

Persist to disk after each layer. Keyed `trip#leg#day`.

**A model call only returns its final message to the caller.** Have each L2 call write structured findings through a tool and return a pointer. Otherwise L3 gets a summary instead of data.

Without persisted state, every L5 question re-runs L2. With it, iteration is cheap.

## Research regime

Every research record carries `source` (climatology | forecast), `as_of`, and `confidence` per day.

November 2026 is outside forecast range, so L2.0 will produce climatology. It must know which it's producing. A climatology profile recommends wider optionality; a forecast profile can commit.

**Refresh path:** re-run L2 alone against existing state, with L3–L5 recomputing off fresh research. Build the entrypoint even if unused tonight.

## Vocabularies come from the spec

`activity_type`, `climate_band`, `carry_mode`, `laundry_access` and `pattern` are closed enums in §9. Use those values exactly. If a fixture needs a value that isn't there, that's a finding to record — not a schema to widen silently.

`activity_type` is a **list**, never a single value. `laundry_access: "possible"` is not a synonym for `"occasional"`.

## Rules — these live in code, not in a prompt

- Capabilities in a leg's `equipment_provided_on_site` are netted out before requirements are generated. They never appear as gaps of any disposition.
- Contingency items are never cut for weight and never treated as waste.
- A-tier items escalate before any reduction.
- `replaceable_locally: "no"` → always `buy_before`.
- `replaceable_locally: "easy"` → default `buy_en_route`.
- Single-use gear needed on one leg only prefers `rent` over `buy`.
- Washable quantities derive from the **longest run of consecutive days without laundry, across leg boundaries** — not trip duration.
- Requirements from defaults are marked low-confidence, not silently included.
- Contradictory findings recorded with `conflicts_with`, never silently resolved.
- Trips needing capabilities outside the model — skills, not equipment — are flagged, not planned for.

## Output

Plain terminal text. No emoji or box-drawing — they break on Windows terminals.

Attire profile by day. Gap list grouped by recommendation, `buy_before` first because it's the only one with a deadline. Carried weight and peak daily-carry weight reported separately.

## As you go

After each stage, explain what was written and why, in plain terms, before moving to the next. If I can't describe what a file does without re-reading it, stop and go back over it.

Prefer the smaller version. A plain JSON file beats a store abstraction. One retry beats a retry policy.

## Done when

- The pipeline runs end to end on the France fixture, stubs included
- L1 produces **5-7 legs** and **exactly 42 days**, `activity_type` a list on every day
- Legs are contiguous, their durations sum to 42, and every day belongs to one
- L2.0 and L2.1 ran concurrently across legs, not one at a time
- An L2 call's search sequence wasn't predictable in advance
- Each L2 call wrote structured findings to disk rather than returning prose
- Research records carry `source` and `as_of`
- L3 output contains no product names and no counts
- L4 matched capabilities to owned items in code, not by asking the model
- Skis, boots, poles and lift pass generate **no gap** on the three UCPA legs
- Prescription medication is `buy_before`; plug adapter is `buy_en_route`
- Washable quantities cite a laundry-free run, not 42 days
- Trip state on disk shows the reasoning, not just the answer
- If L6 was reached: a correction re-ran a strict subset of stages, and `DECISION#*` and `QUESTION#*` survived the re-plan
- `RUN-NOTES.md` records what's stubbed and two things the spec got wrong

## Before calling it finished

**Break it on purpose.** A fixture with no dates. One where the stated duration contradicts the leg durations. What it does is a design decision — make it deliberately.

**Read the state file, not the terminal output.** Does the JSON show reasoning, or only answers?
