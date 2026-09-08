# Trip History — Input Data

**Status:** Scaffolding. Structure and route detail are from what you described; quantities, dates, and bag details are marked `[CONFIRM]` and need your input.

Five past trips, two structural patterns. Borneo excluded — two days, guided, minimal consumables, and hot_humid is already covered by Brazil with far more behind it. A scope decision, not an oversight. See §Notes for why the pattern matters more than the count.

---

## Trip 1 — Brazil

| Field | Value |
|---|---|
| `trip_id` | brazil |
| `duration_days` | ~30 |
| `party_size` | `[CONFIRM]` |
| `date` | `[CONFIRM]` |
| `bag_capacity_grams` | `[CONFIRM]` |
| `pattern` | continuous movement — no fixed base |

| `leg_id` | Location | Days | Climate band | Laundry access | Accommodation and activities |
|---|---|---|---|---|---|
| br-rio | Rio de Janeiro | `[CONFIRM]` | hot_humid | occasional (hostel, paid) | hostel — `day_hike`, `beach`, `city`, `social_evening` |
| br-minas | Minas Gerais | `[CONFIRM]` | temperate_highland | occasional (hostel, paid) | hostel — `city`, `[CONFIRM — day_hike?]` |
| br-sp | São Paulo | `[CONFIRM]` | temperate | occasional (hostel, paid) | hostel — `city`, `social_evening` |

**Notes:** Everything carried throughout, no base to leave things at. Minas is meaningfully cooler and higher than Rio, so this trip has real climate variation inside one month. Beach and city dress norms differ enough to matter for what gets packed.

---

## Trip 2 — Argentina (masters exchange)

| Field | Value |
|---|---|
| `trip_id` | argentina |
| `duration_days` | ~60 |
| `party_size` | `[CONFIRM]` |
| `date` | `[CONFIRM]` |
| `bag_capacity_grams` | `[CONFIRM]` |
| `pattern` | **hub and spoke** — fixed base with side trips |

| `leg_id` | Location | Days | Climate band | Laundry access | Carry mode and activities |
|---|---|---|---|---|---|
| ar-bsas | Buenos Aires (base) | ~45 | temperate | frequent (Airbnb, in-unit) | Airbnb, base — `study`, `professional` (MBA exchange), `language_exchange`, `city`, `social_evening` |
| ar-uruguay | Uruguay | 4 | temperate | none | `[CONFIRM]`, subset from base — `city`, `beach` |
| ar-mendoza | Mendoza | 7 | dry_continental | `[CONFIRM]` | `[CONFIRM]`, subset from base — `day_tour`, `city` |
| ar-patagonia | Torres del Paine, Chile | 8 | cold_wet_windy | none (8 days) | refugios and camping — `multiday_hike` |

**Notes:** This is the most valuable record in the set. A fixed base in Buenos Aires with four side trips of different lengths, climates, and carry requirements — including a self-supported multi-day hike where the constraint tightens dramatically. Everything not needed for a side trip stayed in Buenos Aires.

---

## Trip 3 — Europe (undergraduate exchange)

| Field | Value |
|---|---|
| `trip_id` | europe-exchange |
| `duration_days` | ~90 |
| `party_size` | `[CONFIRM]` |
| `date` | `[CONFIRM]` |
| `bag_capacity_grams` | `[CONFIRM]` |
| `pattern` | hub and spoke — UK base with continental side trips |

| `leg_id` | Location | Days | Climate band | Laundry access | Carry mode and activities |
|---|---|---|---|---|---|
| eu-uk | UK (base) | `[CONFIRM]` | cool_wet | frequent (student housing, shared) | student housing, base — `study`, `professional` (business school undergrad), `language_exchange`, `city`, `social_evening` |
| eu-czech | Czech Republic | `[CONFIRM]` | continental | possible (Airbnb) | Airbnb, subset — `language_exchange`, `city`, `social_evening` |
| eu-austria | Austria | `[CONFIRM]` | continental | possible (Airbnb) | Airbnb, subset — `city` |
| eu-netherlands | Netherlands | `[CONFIRM]` | cool_wet | possible (Airbnb) | Airbnb, subset — `city` |
| eu-denmark | Denmark | `[CONFIRM]` | cool_wet | possible (Airbnb) | Airbnb, subset — `city` |

**Notes:** Longest trip in the set. Same hub-and-spoke structure as Argentina, which means the pattern repeats across two trips — that's what makes it a pattern rather than an anecdote. Budget-airline cabin bag limits likely constrained the side trips more tightly than the main bag.

---

## Trip 4 — Spain and Munich (language study)

| Field | Value |
|---|---|
| `trip_id` | spain-munich |
| `duration_days` | ~35 |
| `party_size` | `[CONFIRM]` |
| `date` | `[CONFIRM]` |
| `bag_capacity_grams` | `[CONFIRM]` |
| `pattern` | hub and spoke — Madrid base |

| `leg_id` | Location | Days | Climate band | Laundry access | Carry mode and activities |
|---|---|---|---|---|---|
| es-madrid | Madrid (base) | ~30 | hot_dry | frequent (homestay, possibly done for you) | homestay, base — `study`, `language_exchange`, `city`, `social_evening` |
| es-barcelona | Barcelona | `[CONFIRM]` | mediterranean | none | `[CONFIRM]`, subset — `city`, `beach` |
| es-sevilla | Sevilla | `[CONFIRM]` | hot_dry | none | `[CONFIRM]`, subset — `city` (extreme heat) |
| de-munich | Munich | 4 | continental | none | `[CONFIRM]`, subset — `city` |

**Notes:** Third instance of the hub-and-spoke pattern. Sevilla is materially hotter than Madrid; Munich materially cooler. Same trip, opposite ends of the range.

---

## Trip 5 — Acatenango, Guatemala

| Field | Value |
|---|---|
| `trip_id` | acatenango |
| `duration_days` | 2 (1 night) |
| `party_size` | `[CONFIRM]` |
| `date` | `[CONFIRM]` |
| `climate_band` | cold_altitude |
| `accommodation_type` | cabin at base camp, outfitter-run `[CONFIRM what was supplied]` |
| `pattern` | standalone self-supported |
| `activity_type` | `altitude_ascent` |

**Notes:** Kept because `cold_altitude` appears nowhere else in the set. Confirm what the outfitter supplied — if tents, bags, or meals were provided, those items must not be attributed to your inventory.

---

## Notes on the data

**The structural finding: three of five trips are hub and spoke.** Argentina, Europe, and Spain all follow the same shape — a fixed base with a stable full inventory, and side trips carrying a subset under a tighter constraint. Brazil is the exception, continuous movement with everything carried.

That is a genuinely better structure than anything the hiking scope offered:

| Travel pattern | Supply chain function |
|---|---|
| Fixed base holding full inventory | Central warehouse / distribution centre |
| Side trip carrying a subset | Forward deployment to a spoke |
| Deciding what goes on a side trip | Allocation across echelons |
| Returning to base to swap gear | Replenishment cycle |
| Brazil's continuous movement | Single-echelon, everything carried |
| Patagonia leg inside Argentina | Constraint tightening within a period |

The Patagonia leg is the sharpest case: an 8-day self-supported hike nested inside a 2-month city-based trip. The same trip contains both the loosest and tightest capacity constraints in your entire history, and the agent has to reason about both.

**Segmentation.** Four trips across roughly eight climate bands is still thin per band, but `temperate` and `cool_wet` each appear multiple times across trips, so those two can support rules. Start there.

**Why accommodation matters.** It is the best available proxy for two things the model needs. First, laundry access, which drives washable item quantities — a homestay in Madrid and eight days of refugios in Patagonia sit at opposite ends of that range, and the gap between them is the entire argument for sizing to replenishment cycle rather than trip length. Second, whether a fixed base existed to leave things at, which is what makes a trip hub-and-spoke rather than single-echelon.

**Why activity types matter.** They explain variance the agent would otherwise misread. Trail shoes carried in Brazil and worn twice is not over-packing — it is a two-day activity. Study legs carry a different daily load than tourist legs: a laptop and notebook every day, and a dress norm closer to smart-casual than travel wear. Without the activity type, the reconciliation logic sees only the quantity.

**The `professional` value is doing real work here.** Two of these trips were business school — undergraduate in the UK, MBA in Buenos Aires. That means presentations, networking, and faculty settings, all with a dress norm that cannot be researched from weather and cannot reliably be improvised abroad in the right size or style. A packing model built only around terrain has no concept of it. This is the strongest argument in the data for why the system is scoped to long-stay travel rather than hiking.

**What to fill in.** Beyond `[CONFIRM]` fields: packed and used lines per trip. Prioritise clothing (where the laundry-cycle logic lives) and anything that ran out, wore out, was discarded, or was shipped home — disposal is the strongest over-packing signal in the model.

**Base-held vs. carried.** For the three hub-and-spoke trips, record whether an item stayed at base or travelled on side trips. Without that flag the allocation logic has nothing to learn from.
