# Packing agent

Plans what to pack for long-stay travel out of one bag — weeks or months, usually
with a base, usually with a study, work or social component alongside whatever
hiking or instructed sport is in the middle. It researches the conditions and the
logistics itself, derives quantities from arithmetic rather than judgment, matches
them against what you already own, and then argues with you about the result.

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

L6 is the same split from the other side: the model names the topics a
correction touched, and code maps those to stages and refuses to drop anything
write-once, append-only or human-authored.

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

    npm test          # 109 tests
    npm run typecheck

A full run on the France fixture costs roughly $20, most of it L2's twelve
research calls. `npm run resume` is a couple of dollars.

## Where things are

- `specs/spec-v1.1.md` — the spec. §7 architecture, §8a the re-plan loop, §9 the
  data model and every closed vocabulary, §10 the rules, §13 acceptance criteria.
- `CLAUDE.md` — the rules that are easy to violate while writing plausible code.
- `RUN-NOTES.md` — what each stage actually did, every defect found by running
  it, and what the spec got wrong.
- `BUILD.md` — build order and what "done" means.
- `src/prompts/*.md` — system prompts, loaded at runtime. Edit the markdown.

## What is not built

- **The two-bag problem.** `fixtures/trip-kilimanjaro.txt` has a portered 15 kg
  duffel you cannot reach between camps and a daypack you carry all day. The
  model has one `daily_load` per leg and one `bag_capacity_grams` per trip, so
  "the altitude medication goes in the daypack, not the duffel" cannot be
  expressed at all. Written up in `RUN-NOTES.md`; needs a model change, not an
  enum.
- **Two of the three fixtures have never been run.** Only the France trip has.
  Kilimanjaro and Mount Baker are specified and untouched.
- **L6 runs one pass.** `MAX_PASSES` is declared and never enforced; the loop
  reacts to one round of answers and stops rather than iterating to a stop
  condition.
- **`sourcing_window` is a single leg**, while rentals are per-centre. Booking a
  helmet at one resort does not cover the next two.
- **Everything in `specs/spec-v2.md`** — reconciliation, post-trip logging,
  constrained optimisation, any UI, deployment. All of it needs trip history
  that does not exist yet.
- **No CI.** Tests and typecheck are run by hand.
