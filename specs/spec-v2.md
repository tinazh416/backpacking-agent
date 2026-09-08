# Travel Packing Agent — v2 Specification

**Scope:** everything deferred from v1. All of it requires trip history — packed and used lines across multiple trips — which does not exist yet.

**Prerequisite:** at least one trip logged with what was packed *and* what was actually used. Without that, nothing here can run.

---

## 1. What v2 adds

v1 plans forward: research a trip, derive requirements, net against inventory, recommend sourcing. It cannot learn, because it has no record of whether its recommendations were any good.

v2 closes the loop. After a trip, the agent compares what was packed against what was used, works out where its estimates were wrong, asks about anything ambiguous, and corrects itself for next time.

That loop — plan, travel, measure, correct — is the difference between a research tool and a planning system.

## 2. Domain mapping

| What the system does | Supply chain function | Plain terms |
|---|---|---|
| Compares packed against used | Planned vs. actual consumption | Was the forecast any good |
| Notices consistent over-packing | Forecast bias | Wrong in the same direction every time |
| Adjusts its own estimates | Forecast error correction | Learning from being wrong |
| Asks when a pattern is ambiguous | Planner exception review | Escalate rather than guess |
| Flags items carried and never used | Excess and obsolete (E&O) | Weight that earns nothing, trip after trip |
| Flags items shipped home mid-trip | E&O write-off | You paid to carry it, then paid to get rid of it |
| Flags items that ran out | Stockout | Ran short of something needed |
| Flags items that wore out early | Shelf life / obsolescence | Expired in use rather than being consumed |
| Adjusts buffer after a stockout | Safety stock re-parameterisation | The buffer itself should learn |
| Quantities from laundry frequency | Inventory turns | How fast stock cycles |
| Compares stock position across trips | Cycle counting | Periodic check that record matches reality |
| Allocates across base and side trips | Multi-echelon allocation | Splitting limited capacity by location |
| Optimises under the capacity ceiling | Constrained optimisation | Best plan that fits |
| Plan, travel, measure, correct | Closed-loop planning (S&OP) | The cycle that makes forecasts improve |

**Safety stock re-parameterisation is the sharpest capability here.** Most systems set buffer levels once and never revisit them. A system that adjusts its own buffer after a stockout is doing something genuinely harder than reporting one.

## 3. Additional agent capabilities

v2 adds two to the v1 set:

**Resolve (extended)** — closes an exception with a root cause and disposition, recorded so the same anomaly isn't re-litigated on the next run. In v1 resolve only closes open questions; here it closes variance exceptions.

**Optimize** — given corrected rates, a capacity ceiling, and criticality tiers, produces the best plan available. May not cut A-tier items to fit; presents the trade-off instead.

## 4. Additional data model

**Packed line** — `trip_id`, `item_id`, `qty_packed`, `held_at_base` (bool)

**Used line** — `trip_id`, `item_id`, `qty_used`, `status` (used / unused / ran_out / wore_out / discarded / shipped_home)

**Exception** — `trip_id`, `item_id`, `variance_type`, `root_cause`, `resolution_notes`, `resolved_at`

**Forecast state** (per item, per climate band) — `rolling_use_rate`, `unit_basis`, `variance_history`, `current_buffer_qty`, `confidence`, `conditions_caveat`, `last_updated`

`held_at_base` is what makes multi-echelon allocation learnable. Without it there's no record of what travelled and what stayed.

## 5. Exception detection rules

- **Dead stock** — item unused across 3 consecutive trips in the same climate band.
- **Stockout** — item marked `ran_out` or `wore_out`.
- **Off-baseline** — usage more than 30% off the item's rolling average for that band.
- **Disposal signal** — item shipped home or discarded mid-trip. Weighted higher than simple non-use, since it's a decision rather than an omission.

**The contingency carve-out from v1 §9 still applies.** A contingency item is never flagged as dead stock on non-use alone. Non-use is the point.

Thresholds are tunable once history supports it.

## 6. Root cause taxonomy

| Root cause | Correction applied |
|---|---|
| Trip cut short or extended | Discount the variance; don't adjust the baseline |
| Climate differed from research | Adjust rate for that band; record caveat |
| Laundry more or less available than expected | Adjust the replenishment assumption, not the item rate |
| Bought a replacement en route | Reattribute usage; flag local availability as easier than modelled |
| Item wore out early | Flag durability, not quantity |
| Guessed wrong on quantity | Correct the rate directly |

Each root cause maps to a *different* correction. That mapping is the substance of the design — without it, every variance would be treated as a bad estimate.

## 7. Acceptance criteria

1. **Given** an item over-packed across 3+ trips in the same band, **when** reviewed, **then** the rate is lowered with a rationale, without asking.
2. **Given** inconsistent variance across trips, **when** reviewed, **then** the agent inquires before writing.
3. **Given** a user explanation citing conditions, **when** the model updates, **then** the explanation appears in `conditions_caveat` and the rate reflects it.
4. **Given** a contingency item unused across 3 trips, **then** it is not flagged as dead stock.
5. **Given** a resolved exception, **when** the agent runs again, **then** it isn't re-raised.
6. **Given** a capacity ceiling that can't be met, **when** optimising, **then** it presents the trade-off rather than silently cutting.
7. **Given** a stockout event, **when** the buffer is re-parameterised, **then** the change is recorded with its trigger.

## 8. Post-trip logging — the adoption problem

**This is where the product dies if the design is wrong.** Reconciliation requires the user to log what they actually used, at the exact moment they least want to — unpacking after a long trip. No amount of good reasoning downstream survives a data intake nobody completes.

Mitigations:

- **Ask about interesting items only.** The agent knows what it predicted; ask about the ten where prediction and plausibility diverge, not all sixty.
- **Accept coarse answers.** "Never wore it," "ran out near the end," "fine" are usable. Demanding exact counts guarantees no data.
- **Prompt at the right moment.** The trip end date is known; the agent can open the conversation rather than waiting to be summoned.
- **Log opportunistically.** Anything discarded or shipped home mid-trip can be recorded when it happens, which is when the user actually remembers.

The v1 success measure — share of variances requiring a question, falling over time — is also the measure of whether this surface works.

## 9. Success measures

| Goal | Measure |
|---|---|
| Reduce dead weight carried | Grams carried-but-unused per trip, trending down over 3+ trips |
| Eliminate shortfalls | Count of ran_out and wore_out events, trending to zero |
| Improve estimates | Share of variances requiring a user question, falling as the model learns |

All three need a baseline from the first logged trip.

## 10. Assumptions and risks

| Assumption | Risk if wrong |
|---|---|
| User will log post-trip data | Reconciliation never runs; the whole of v2 is dead |
| Recalled trip data is accurate | Corrections built on bad baselines |
| 3 trips is enough to establish a pattern | Premature corrections from noise |
| Party size scales requirements linearly | Shared items over-counted for groups |

**Data constraint:** available history is four trips — Brazil, Argentina, Europe exchange, Spain — plus Acatenango. Climate bands `temperate` and `cool_wet` each appear across multiple trips and can support rules; the rest are n=1. Synthetic trips may be seeded for demonstration and labelled as such.

## 11. Effort estimate

| Capability | Estimate |
|---|---|
| Reconciliation and model correction | 6–8 hrs |
| Post-trip logging interaction | 4–6 hrs |
| Optimisation under capacity ceiling | 4–6 hrs |
| Multi-echelon allocation | 4–6 hrs |
| Visual reporting layer | 8–12 hrs |

The visual layer costs more than the reconciliation half and delivers less, which is why it sits last.

## 12. Open questions

1. How many trips before a pattern is trustworthy? Assuming 3, unvalidated.
2. How is "used" defined for clothing — worn once, or worn regularly?
3. Is the forecast model append-only, or may the agent revise past conclusions?
4. Should legs be modelled for allocation, or is trip-level sufficient?
5. How should items bought mid-trip enter inventory for future trips?
