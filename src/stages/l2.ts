/**
 * L2.0 conditions research and L2.1 logistics research.
 *
 * STUB. Hardcoded findings, no web access, no model call. The real version is a
 * parallel query() per leg with scoped tools, writing findings into the store
 * directly. What is real here is the fan-out shape: both branches run at once,
 * and each branch fans out across all six legs at once.
 *
 * Note the source field. Today is months before departure, so every finding is
 * climatology. write_research rejects anything labelled forecast beyond range,
 * which is the check that stops L3 committing on a guess.
 */

import type { Leg, ResearchFinding, StageResult } from '../types.js';
import { writeResearch } from '../tools/handlers.js';
import { isLegKey, legsPrefix } from '../store/keys.js';
import type { TripStore } from '../store/store.js';

const AS_OF = new Date().toISOString().slice(0, 10);

export interface ResearchBatch {
  leg_id: string;
  topic: string;
  as_of: string;
  findings: ResearchFinding[];
}

function finding(
  leg_id: string,
  topic: string,
  text: string,
  confidence: number,
  provenance: string,
  conflicts_with?: string[],
): ResearchFinding {
  return {
    leg_id,
    day_id: null,
    topic,
    finding: text,
    source: 'climatology',
    as_of: AS_OF,
    confidence,
    provenance,
    conflicts_with,
  };
}

// --- L2.0 conditions --------------------------------------------------------

const CONDITIONS: Record<string, [string, number][]> = {
  chamonix: [
    ['Valley floor around 1035m. Late November daytime near freezing, overnight below. Damp rather than dry cold.', 0.6],
    ['Ski areas not yet open at this date. Time on snow is unlikely this week.', 0.7],
  ],
  'val-thorens': [
    ['2300m, above the treeline, no natural shelter. Wind exposure high across the whole area.', 0.7],
    ['Range across a single day runs roughly -15C on an exposed lift to around +5C in the village.', 0.55],
    ['UV on snow at altitude is high even under cloud. Eye and skin protection is not optional.', 0.75],
    ['Beginner instruction means long stationary periods and repeated contact with snow. Heat generation is low and wetting-out is the main failure.', 0.7],
  ],
  tignes: [
    ['2100m, largely above the treeline. Comparable exposure to Val Thorens, marginally more sheltered in Val Claret itself.', 0.6],
    ['At initie level, more time moving and less standing than the beginner week.', 0.5],
  ],
  'annecy-course': [
    ['Around 450m. December daytime close to freezing, damp, frequent low cloud.', 0.6],
    ['Walking to class daily on wet pavement rather than snow.', 0.65],
  ],
  'annecy-christmas': [
    ['Same band as the preceding week. No material change in conditions.', 0.6],
  ],
  'ucpa-newyear': [
    ['High alpine, comparable to the earlier UCPA weeks. Coldest part of the trip on average.', 0.5],
  ],
};

// --- L2.1 logistics ---------------------------------------------------------

const LOGISTICS: Record<string, [string, number, string][]> = {
  chamonix: [
    ['Year-round town with full mountain retail. The easiest place on the trip to buy anything missing, and the last one before three weeks of resort pricing.', 0.8, 'trip description, corroborated by town profile'],
    ['Laundry at the accommodation is unconfirmed. Treat as possible, not occasional, until someone checks.', 0.3, 'unconfirmed'],
    ['Rental of ski outerwear is available in town but the ski areas are shut this week, so there is nothing to rent it for.', 0.6, 'town retail listings'],
  ],
  'val-thorens': [
    ['Centre issues skis, boots, poles and a lift pass on arrival and reclaims them on the last morning. Meals are communal and included.', 0.85, 'operator description of its own inclusions'],
    ['Helmet inclusion is not stated in the same list as skis and boots. Unconfirmed.', 0.25, 'absence of evidence, not evidence of absence'],
    ['Dormitory rooms, and the description states the room does not lock. A laptop left in the room is unsecured for the week.', 0.8, 'trip description'],
    ['Laundry at UCPA centres is unconfirmed and commonly absent or paid.', 0.3, 'unconfirmed'],
    ['Resort retail is captive and priced accordingly. A poor place to buy anything forgotten.', 0.7, 'resort profile'],
  ],
  tignes: [
    ['Same operator inclusions as Val Thorens: skis, boots, poles, lift pass, meals.', 0.85, 'operator description of its own inclusions'],
    ['Laundry unconfirmed.', 0.3, 'unconfirmed'],
  ],
  'annecy-course': [
    ['Accommodation is expected to have a washing machine, but the description says "should", not "does".', 0.45, 'trip description, hedged'],
    ['Real town retail. A workable second sourcing option after Chamonix, though later in the trip.', 0.7, 'town profile'],
    ['Cafes close around 19:00, so the 16:00-24:00 working block cannot happen outside the accommodation.', 0.8, 'trip description'],
  ],
  'annecy-christmas': [
    ['Same accommodation as the preceding week. Laundry expectation carries over, still unconfirmed.', 0.45, 'trip description, hedged'],
    ['Retail closed or reduced over the Christmas period. Not a sourcing window despite the town being suitable.', 0.6, 'seasonal closure, general'],
  ],
  'ucpa-newyear': [
    ['Same operator inclusions again. Centre not named in the description, so the specific location is unconfirmed.', 0.5, 'operator pattern, location unconfirmed'],
    ['Laundry unconfirmed.', 0.3, 'unconfirmed'],
  ],
};

function batchesFor(
  legs: Leg[],
  topic: string,
  table: Record<string, [string, number, string?][]>,
  defaultProvenance: string,
): ResearchBatch[] {
  return legs.map((leg) => ({
    leg_id: leg.leg_id,
    topic,
    as_of: AS_OF,
    findings: (table[leg.leg_id] ?? []).map(([text, conf, prov]) =>
      finding(leg.leg_id, topic, text, conf, prov ?? defaultProvenance),
    ),
  }));
}

async function runBranch(
  store: TripStore,
  tripId: string,
  legs: Leg[],
  topic: string,
  table: Record<string, [string, number, string?][]>,
  defaultProvenance: string,
  stage: string,
): Promise<StageResult<ResearchBatch[]>> {
  const batches = batchesFor(legs, topic, table, defaultProvenance);

  // Fan out across legs simultaneously. All six at once, not one after another.
  const results = await Promise.all(
    batches.map(async (b) => writeResearch(store, tripId, b)),
  );

  const keys: string[] = [];
  results.forEach((r, i) => {
    if (r.ok) keys.push(...r.keysWritten);
    // Partial failure: proceed with what returned, log what did not.
    else console.error(`  [${stage}] leg ${batches[i].leg_id} rejected: ${r.error}`);
  });

  return { stage, stubbed: true, keysWritten: keys, output: batches };
}

export function readLegs(store: TripStore, tripId: string): Leg[] {
  return store
    .keys(legsPrefix(tripId))
    .filter(isLegKey)
    .map((k) => store.get<Leg>(k)!)
    .sort((a, b) => a.start_date.localeCompare(b.start_date));
}

export async function runL2(
  store: TripStore,
  tripId: string,
): Promise<[StageResult<ResearchBatch[]>, StageResult<ResearchBatch[]>]> {
  const legs = readLegs(store, tripId);
  if (legs.length === 0) throw new Error('L2: no legs in trip state. L1 must run first.');

  // L2.0 and L2.1 are independent, so they are issued together.
  return Promise.all([
    runBranch(store, tripId, legs, 'conditions', CONDITIONS, 'climatology, regional', 'L2.0'),
    runBranch(store, tripId, legs, 'logistics', LOGISTICS, 'operator and town sources', 'L2.1'),
  ]);
}
