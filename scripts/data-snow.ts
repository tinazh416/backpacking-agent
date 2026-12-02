/**
 * Append snow-exposure findings to a trip's research, from the warehouse.
 *
 *   npm run data:snow <tripId>            show what would be written
 *   npm run data:snow <tripId> -- --write write it
 *
 * An explicit refresh like `npm run resume`, not a stage. It writes only:
 *   LEG#*#RESEARCH#conditions:snow#<today>   append-only; refused if it exists
 *   QUESTION#snow-underfoot-<leg>            open, when the village is on snow
 * through the same handlers L2 and L5 use, recorded as data:snow-exposure.
 * Calls no model. Then `npm run snow:replan` lets L3 read them.
 */

import { WAREHOUSE_FILE, openWarehouse } from '../src/data/warehouse.js';
import { TripStore } from '../src/store/store.js';
import { questionKey } from '../src/store/keys.js';
import { recordOpenStatement, writeResearch } from '../src/tools/handlers.js';
import { tripSnowExposure, snowResearchKey } from '../src/data/snow/load.js';
import { SNOW_WRITER, snowFindings, snowQuestion } from '../src/data/snow/findings.js';

async function main(): Promise<void> {
  const tripId = process.argv[2];
  const write = process.argv.includes('--write');
  if (!tripId || tripId.startsWith('--')) throw new Error('usage: npm run data:snow <tripId> [-- --write]');
  const asOf = new Date().toISOString().slice(0, 10);

  const wh = await openWarehouse(WAREHOUSE_FILE, true);
  const legs = await tripSnowExposure(wh.conn, tripId).finally(() => wh.close());
  const store = new TripStore(tripId, 'state');
  let wrote = 0;

  for (const { exposure, hashes, conflicts } of legs) {
    console.log(`\n${exposure.leg_id}  ${exposure.resort?.resort_name ?? '(no resort)'}  village ${exposure.village_m ?? '?'} m`);
    for (const why of exposure.no_result) console.log(`  NO FINDING: ${why}`);
    const batch = snowFindings(exposure, hashes, asOf, conflicts);
    for (const f of batch?.findings ?? []) console.log(`  [conf ${f.confidence}] ${f.finding}`);
    if (conflicts.length) console.log(`  conflicts_with: ${conflicts.join(', ')}`);
    const q = snowQuestion(exposure);
    if (q) console.log(`  open question ${q.question_id}: ${q.statement}`);
    if (!write || !batch) continue;

    if (store.has(snowResearchKey(tripId, exposure.leg_id, asOf))) {
      console.log(`  already written for ${asOf}; research is append-only, so nothing changed`);
      continue;
    }
    const r = writeResearch(store, tripId, batch, SNOW_WRITER);
    if (!r.ok) throw new Error(r.error);
    wrote += r.keysWritten.length;
    console.log(`  wrote ${r.keysWritten.join(', ')}`);
    if (q && !store.has(questionKey(tripId, q.question_id))) {
      const qr = recordOpenStatement(store, tripId, q, SNOW_WRITER);
      if (!qr.ok) throw new Error(qr.error);
      wrote += qr.keysWritten.length;
      console.log(`  wrote ${qr.keysWritten.join(', ')}`);
    }
  }
  if (write && wrote > 0) console.log(`\nflushed ${store.flush()} (${wrote} keys)`);
  if (!write) console.log('\ndry run: nothing written. Add -- --write to append these findings.');
}

main().catch((err: unknown) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
});
