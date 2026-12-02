/**
 * Re-run L3, L4 and L5 after `npm run data:snow`, through the existing L6
 * replan path, and report what changed.
 *
 *   npm run snow:replan <tripId>              show what would run and the expected cost
 *   npm run snow:replan <tripId> -- --yes     run it (L3 calls a model)
 *
 * The topic is known -- data:snow wrote conditions:snow -- so this is L6's
 * code half without its model half: planInvalidation names the reach from the
 * topic, applyInvalidation drops the regenerable keys, makeReplanRunner runs
 * the stages. L5 here is renderPlan, not a conversation.
 */

import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { TripStore } from '../src/store/store.js';
import { matchKey, profileKey, telemetryPrefix } from '../src/store/keys.js';
import type { Gap, ProfileEntry, Requirement } from '../src/types.js';
import { applyInvalidation, planInvalidation } from '../src/l6/invalidate.js';
import { makeReplanRunner } from '../src/l6/runner.js';
import { RunRecorder } from '../src/telemetry.js';
import { SNOW_TOPIC } from '../src/data/snow/findings.js';
import { diffPlans, type PlanSnapshot } from '../src/data/snow/diff.js';

const OUT = 'data/warehouse/snow-replan';

function snapshot(store: TripStore, tripId: string): PlanSnapshot {
  return {
    profile: store.get<ProfileEntry[]>(profileKey(tripId)) ?? [],
    gaps: store.get<{ gaps: Gap[] }>(matchKey(tripId))?.gaps ?? [],
    requirements: store.list<Requirement>(`TRIP#${tripId}#REQUIREMENT`),
  };
}

async function main(): Promise<void> {
  const tripId = process.argv[2];
  if (!tripId || tripId.startsWith('--')) throw new Error('usage: npm run snow:replan <tripId> [-- --yes]');
  const store = new TripStore(tripId, 'state');
  const plan = planInvalidation(store, [], [], [SNOW_TOPIC]);
  console.log(`topic ${SNOW_TOPIC} reaches ${plan.stages.join(', ')}; drops ${plan.toDrop.length} regenerable keys`);
  console.log('expected cost: L3 about $3.25-$5.04 on this trip (last three runs), capped at its own $6 ceiling; L4 and L5 $0');
  if (!process.argv.includes('--yes')) {
    console.log('not run. Add -- --yes to run it.');
    return;
  }

  mkdirSync(OUT, { recursive: true });
  const before = snapshot(store, tripId);
  writeFileSync(`${OUT}/${tripId}-before.json`, JSON.stringify(before, null, 2));

  // Work on a copy. The replan path drops the regenerable keys before L3 runs,
  // which is right inside L6 but means a stage that fails (it has: "Not logged
  // in") leaves the real trip with no plan at all. The copy is promoted only if
  // L3 and L4 both ran; otherwise state/ is untouched except for the TELEMETRY
  // record of the attempt, which is true and append-only.
  const work = mkdtempSync(join(tmpdir(), 'snow-replan-'));
  copyFileSync(join('state', `${tripId}.json`), join(work, `${tripId}.json`));
  const copy = new TripStore(tripId, work);

  // Spend as it lands, the same way the web runner measures it: cost arrives
  // on the stage's result message and is reported through onSpend.
  let spent = 0;
  const recorder = new RunRecorder({ tripId, entrypoint: 'snow:replan', store: copy });
  applyInvalidation(copy, plan);
  const result = await recorder.around(
    'L6 replan',
    () => makeReplanRunner(copy, tripId, before.profile, { onSpend: (d) => { spent += d; } })(plan.stages),
    () => ({ metrics: { cost_usd: spent, tool_calls: 0, turns: 0, max_turns: 0 } }),
  );
  recorder.finish(null);
  copy.flush();

  if (!(result.ran.includes('L3') && result.ran.includes('L4'))) {
    const real = new TripStore(tripId, 'state');
    for (const k of copy.keys(telemetryPrefix(tripId))) {
      if (!real.has(k)) real.put(k, copy.get(k), 'snow:replan');
    }
    real.flush();
    rmSync(work, { recursive: true, force: true });
    console.error(`\nran ${result.ran.join(', ') || 'nothing'} for $${spent.toFixed(2)}\n${result.summary}`);
    console.error('\nThe plan in state/ was NOT changed: L3 and L4 did not both run. Only the TELEMETRY record of this attempt was added.');
    process.exitCode = 1;
    return;
  }
  copyFileSync(join(work, `${tripId}.json`), join('state', `${tripId}.json`));
  rmSync(work, { recursive: true, force: true });

  const after = snapshot(new TripStore(tripId, 'state'), tripId);
  writeFileSync(`${OUT}/${tripId}-after.json`, JSON.stringify(after, null, 2));
  const diff = diffPlans(before, after);
  writeFileSync(`${OUT}/${tripId}-diff.json`, JSON.stringify({ ran: result.ran, summary: result.summary, cost_usd: spent, ...diff }, null, 2));

  console.log(`\nran ${result.ran.join(', ') || 'nothing'} for $${spent.toFixed(2)}\n${result.summary}`);
  console.log(`\nprofile entries ${diff.entries.before} -> ${diff.entries.after}; ${diff.needs.length} day needs changed, ${diff.needs_citing_snow.length} citing snow`);
  for (const n of diff.needs_citing_snow) {
    console.log(`  ${n.day_id} ${n.slot}: ${n.change} ${n.before ?? '-'} -> ${n.after ?? '-'}  "${n.rationale.slice(0, 140)}"`);
  }
  console.log(`gaps changed: ${diff.gaps.length}`);
  for (const g of diff.gaps) console.log(`  ${g.slot}: ${g.change} ${g.before ?? '-'} -> ${g.after ?? '-'}`);
  console.log(`requirements changed: ${diff.requirements.length}`);
  for (const r of diff.requirements) console.log(`  ${r.slot}: ${r.before ?? '-'} -> ${r.after ?? '-'}`);
  console.log(`\nfull report: ${OUT}/${tripId}-diff.json`);
}

main().catch((err: unknown) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
});
