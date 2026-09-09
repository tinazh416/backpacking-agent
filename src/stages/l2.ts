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
//
// Keyed by climate band rather than by leg id. Real L1 names its own legs and
// splits them where it judges best, so a table keyed by leg id silently
// returned nothing the moment L1 stopped being a stub.

const BY_CLIMATE: Record<string, [string, number][]> = {
  alpine_winter_low: [
    ['Sheltered valley around 1000m. Late November daytime near freezing, overnight below. Damp rather than dry cold.', 0.6],
    ['Lifts are typically not open this early in the season at valley resorts.', 0.55],
  ],
  alpine_winter_high: [
    ['Above the treeline with no natural shelter. Wind exposure high across the whole area.', 0.7],
    ['Range across a single day runs roughly -15C on an exposed lift to around +5C in the village.', 0.55],
    ['UV on snow at altitude is high even under cloud. Eye and skin protection is not optional.', 0.75],
  ],
  cool_wet: [
    ['Daytime close to freezing, damp, frequent low cloud. Wet pavement rather than snow.', 0.6],
    ['Indoor and outdoor swing across a teaching day is wider than the outdoor range alone.', 0.5],
  ],
};

const DEFAULT_CONDITIONS: [string, number][] = [
  ['No band-specific climatology in the stub. Treat as unresearched.', 0.2],
];

// --- L2.1 logistics ---------------------------------------------------------
//
// Derived from what the leg itself declares. Note what is NOT here: no finding
// carries `resolves`, so no leg's laundry is confirmed and every one stays
// `possible`. A stub must not invent a confirmation -- that is the whole point
// of the field, and inventing one would hand L4 a shorter dry run than the
// evidence supports.

function logisticsFor(leg: Leg): [string, number, string][] {
  const out: [string, number, string][] = [];

  if (leg.equipment_provided_on_site.length > 0) {
    out.push([
      `Centre issues ${leg.equipment_provided_on_site.join(', ')} on arrival and reclaims them at the end.`,
      0.85,
      'operator description of its own inclusions',
    ]);
    out.push([
      'Anything not named in the operator inclusions is unconfirmed rather than excluded. Absence of evidence is not evidence of absence.',
      0.25,
      'unconfirmed',
    ]);
  }

  if (leg.laundry_access === 'possible') {
    out.push([
      `Laundry at ${leg.location} is unconfirmed. Stays "possible", which sizes as "none", until someone checks.`,
      0.3,
      'unconfirmed',
    ]);
  }

  if (leg.daily_load === 'laptop_daily') {
    out.push([
      'Work happens at the accommodation on this leg, so desk and call-grade connectivity are requirements of the room rather than things to pack.',
      0.7,
      'trip description',
    ]);
  }

  if (out.length === 0) {
    out.push(['Nothing logistical recorded for this leg in the stub.', 0.2, 'stub']);
  }
  return out;
}

function batchesFor(
  legs: Leg[],
  topic: string,
  rows: (leg: Leg) => [string, number, string?][],
  defaultProvenance: string,
): ResearchBatch[] {
  return legs.map((leg) => ({
    leg_id: leg.leg_id,
    topic,
    as_of: AS_OF,
    findings: rows(leg).map(([text, conf, prov]) =>
      finding(leg.leg_id, topic, text, conf, prov ?? defaultProvenance),
    ),
  }));
}

async function runBranch(
  store: TripStore,
  tripId: string,
  legs: Leg[],
  topic: string,
  rows: (leg: Leg) => [string, number, string?][],
  defaultProvenance: string,
  stage: string,
): Promise<StageResult<ResearchBatch[]>> {
  const batches = batchesFor(legs, topic, rows, defaultProvenance);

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
    runBranch(store, tripId, legs, 'conditions', (l) => BY_CLIMATE[l.climate_band] ?? DEFAULT_CONDITIONS, 'climatology, regional', 'L2.0'),
    runBranch(store, tripId, legs, 'logistics', logisticsFor, 'operator and town sources', 'L2.1'),
  ]);
}
