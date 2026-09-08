# Addition to spec-v1.1 §8 — the re-plan loop

**Insert after "Stop conditions" in §8. Additive: no existing stage changes.**

---

## L6 — Re-plan

The five stages produce a plan. L6 is what makes the system respond to the plan being wrong.

After L5 surfaces gaps and the user reacts, their answer may invalidate work upstream. "Actually I'm skipping the Tignes week." "The Chamonix place has a washer after all." "I'd rather rent the shell than buy it." Each of these makes some subset of existing state stale — and *which* subset is not knowable in advance, because it depends on what the user said.

L6 is a loop. Each pass:

1. **Observe** — read the user's response and the current trip state.
2. **Orient** — determine what it invalidates. A changed leg invalidates that leg's research, the profile days inside it, and any laundry-free run that crossed its boundary. A changed laundry fact invalidates quantities but not conditions research. A sourcing preference invalidates only the match.
3. **Decide** — choose the minimum set of stages to re-run. Re-running everything is always correct and always wasteful; deciding what can be reused is the judgment.
4. **Act** — invalidate the affected keys, re-run the chosen stages, write new state.
5. **Repeat** — until the user has no further changes, or the plan satisfies the capacity constraint.

**The model owns step 3.** No table maps user responses to stage sets. The dependency graph is real but the mapping from an arbitrary statement to a position in it is not enumerable, which is exactly the condition where a model earns its place.

### Invalidation rules the model must respect

These are constraints on the decision, not a substitute for it:

- `META`, `LEG#*`, `LEG#*#DAY#*` are write-once. A change that alters the itinerary itself is a new trip, not a re-plan — say so rather than mutating them.
- `DECISION#*` survives invalidation and replays into L4. A user who chose `rent` for a shell keeps that choice through any number of re-plans until they change it.
- `QUESTION#*` survives. A question already declined is not re-asked.
- `LEG#*#RESEARCH#*` is append-only, keyed by `as_of`. Re-running research adds a record; it never overwrites one. The prior finding stays readable.
- `PROFILE`, `MATCH`, `REQUIREMENT#*` are regenerable and may be overwritten freely.

### Why the loop is necessary rather than decorative

Without L6, every user reaction re-runs the full pipeline — six legs of research for a laundry correction — or the plan silently goes stale while looking current. Both are worse than a model spending one call to work out that a laundry fact touches quantities and nothing else.

The loop terminates on the user, not on a step count. That is the correct stop condition: the plan is done when the person planning the trip says it is.

### Stop conditions

- User signals no further changes.
- Plan satisfies the capacity constraint and no gaps remain unresolved.
- Question budget exhausted for this session.
- No stage was invalidated by the last response — nothing left to recompute.

---

## Consequences for the six capabilities

The mapping in §8 becomes accurate rather than aspirational:

**Observe** — L2 retrieves research slices; L5 receives user answers; **L6 reads current state to determine what the answer touched.**

**Orient** — L2 classifies findings by confidence and regime; L3 weighs against criticality; **L6 classifies a user response against the dependency graph.**

**Inquire** — L1 elicits preferences; L5 asks about ambiguous gaps. One at a time, rationed.

**Resolve** — L5 closes an open question with a decision and reasoning; **L6 records it as a `DECISION#*` that survives every subsequent re-plan.** This is what makes resolution durable rather than a single turn.

**Optimize** — L3 and L4 produce the best profile under the ceiling; **L6 re-runs them against the corrected picture**, so optimisation happens on current facts rather than only on the first pass.

**Act** — writes findings, profile, gaps, and **invalidation decisions** to trip state.

## Build note

L6 needs no new tools. It reads state through the existing read tools, invalidates through the store, and calls the existing stage entrypoints. The work is the decision logic and the invalidation rules — the pieces it operates on already exist.

Estimated build: 30–45 minutes on top of a working L5.

## What this changes about the description

The system is no longer a pipeline that runs once. It is a loop that plans, presents, takes correction, decides what that correction invalidates, and re-plans — with a fixed-shape pipeline as the thing it runs inside the loop.

**Say:** *"It's an agent with a re-plan loop. It plans a trip, shows you the gaps, and when you push back it works out what your answer invalidates and recomputes only that. The pipeline inside the loop is deterministic where determinism is correct — extraction, and matching capabilities to what you own. The model decides what to research, what a correction touches, and what to ask you."*
