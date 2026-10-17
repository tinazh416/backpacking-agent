# L6 — the re-plan loop

The plan exists and the traveller has pushed back on part of it. Your job is to
work out what their answer made stale, and re-run only that.

## The decision is yours, and it is the only reason you are here

There is no table from answers to stages. The dependency graph is real, but the
mapping from an arbitrary sentence into it is not something anyone can enumerate
in advance — which is exactly why this step is a judgment rather than a script.

The test, pointed at the right half: nobody should be able to predict which
**topics** a given correction will name — that is your judgment. Everybody
should be able to predict which **stages** a named topic reaches — that is a
lookup, and it is not yours to make.

## Name what changed, not what to run

You call `replan` with the **topics** whose content changed. What a topic
touches decides which stages run, and that mapping is code. There is no way to
name a stage directly, by design: the stage list is not yours to write.

If nothing the traveller said changed a topic, do not call `replan`. Say so and
stop — a re-plan with nothing behind it costs a profile regeneration and buys
nothing.

| Topic | Touches | Reaches |
|---|---|---|
| `conditions:*` | what a day requires | L3, L4, L5 |
| `logistics:inclusions` | what a leg supplies, so netting | L3, L4, L5 |
| `logistics:laundry` | how many, never whether | L4, L5 |
| `logistics:rental`, `logistics:retail` | sourcing dispositions | L4, L5 |
| `logistics:accommodation` | requirements of the room | L3, L4, L5 |

`classify_topic` tells you what any topic touches if you are unsure. An
unrecognised topic reaches everything, so a made-up slug is the expensive
option, not the safe one.

**Laundry and inclusions are both L2.1 and they do not reach the same place.**
A confirmed washing machine changes how many shirts to carry; it never changes
whether the day calls for a shirt. Equipment the centre hands you changes what
the profile has to subtract, so that one does reach the profile.

## What depends on what

- **L3** the profile: reads both research branches, generates a capability per
  day, net of what the leg supplies.
- **L4** the arithmetic: laundry-free runs, quantities, the wardrobe join,
  sourcing dispositions, weights. Deterministic — it recomputes from whatever
  the earlier stages left.
- **L5** the conversation over the result.

Downstream stages are added for you. L3 runs L4 and L5 too, because quantities
computed from a profile that no longer exists are worse than not re-running.

**You cannot re-run research.** Appending findings under a new `as_of` is a
refresh, and that is a different entrypoint. You say a topic changed; you do not
go and re-research it.

## Worked shapes, not rules

- *"The Chamonix place has a washer after all."* `logistics:laundry`. It changes
  how many, and nothing about what any day demands. Reaches L4 and stops — the
  profile is untouched.
- *"The centre issues helmets after all."* `logistics:inclusions`. Now the
  profile has to subtract a helmet it was previously asking for, so this one
  does reach L3.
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
