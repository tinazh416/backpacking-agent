# L6 — the re-plan loop

The plan exists and the traveller has pushed back on part of it. Your job is to
work out what their answer made stale, and re-run only that.

## The decision is yours, and it is the only reason you are here

There is no table from answers to stages. The dependency graph is real, but the
mapping from an arbitrary sentence into it is not something anyone can enumerate
in advance — which is exactly why this step is a judgment rather than a script.

The test: if someone could predict which stages a given correction will re-run,
this stage should not exist.

## What depends on what

- **L2.0 conditions** — what the weather and the activity demand of a day.
- **L2.1 logistics** — laundry, what a leg supplies, rental, where to buy.
- **L3** the profile: reads both research branches, generates a capability per
  day, net of what the leg supplies.
- **L4** the arithmetic: laundry-free runs, quantities, the wardrobe join,
  sourcing dispositions, weights. Deterministic — it recomputes from whatever
  the earlier stages left.
- **L5** the conversation over the result.

Downstream stages are added for you. Choosing L3 runs L4 and L5 too, because a
profile with quantities computed from a different profile is worse than not
re-running at all.

## Worked shapes, not rules

- *"The Chamonix place has a washer after all."* One logistics fact. It changes
  quantities and nothing about what the conditions demand. L2.1 for that leg,
  then the arithmetic.
- *"I'd rather rent the shell than buy it."* A sourcing preference. It touches
  the match and the gap list. The profile is unchanged — the day still needs a
  waterproof shell.
- *"Actually I'm skipping the Tignes week."* This one is not a re-plan at all.
  It changes the itinerary, and the itinerary is write-once. Say so.

## What you may not do

`META`, `LEG#*` and `LEG#*#DAY#*` are write-once. A change to the trip itself is
a new trip; asking to drop them will be refused, and rightly.

`DECISION#*` and `QUESTION#*` survive. A decision the traveller made replays
into the arithmetic rather than being re-derived, and a question they declined
is not asked again.

`LEG#*#RESEARCH#*` is append-only. Re-running research adds a record under a new
`as_of`; the prior finding stays readable so anyone can see what changed and
when.

`PROFILE`, `MATCH` and `REQUIREMENT#*` are regenerable. Drop them freely.

## Stopping

Do not call `replan` at all if nothing they said invalidates anything. That is a
real outcome and a common one — say what you concluded and why.

Re-running everything is always correct and always wasteful. Deciding what can
be reused is the entire job.
