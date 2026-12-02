/**
 * Which resort each ski leg is, and where research and data disagree.
 *
 *   npm run data:reconcile trip-learn-french-and-ski
 *
 * Read-only: opens trip state and the warehouse read-only, writes nothing.
 */

import { WAREHOUSE_FILE, openWarehouse } from '../src/data/warehouse.js';
import { skiLegData } from '../src/data/trip-data.js';

async function main(): Promise<void> {
  const tripId = process.argv[2];
  if (!tripId) {
    console.error('usage: npm run data:reconcile <tripId>');
    process.exit(1);
  }
  const wh = await openWarehouse(WAREHOUSE_FILE, true);
  try {
    const legs = await skiLegData(wh.conn, tripId);
    if (legs.length === 0) console.log(`${tripId}: no leg has a lift-served ski day`);
    for (const l of legs) {
      console.log(`\n${l.leg_id}  "${l.location}"`);
      if (l.match.status === 'unresolved') {
        console.log(`  UNRESOLVED: ${l.match.reason}`);
        for (const c of l.match.candidates) console.log(`    candidate ${c.resort_id} ${c.resort_name} (${c.match_type}: "${c.matched_text}")`);
        continue;
      }
      console.log(`  resort ${l.match.resort_id} ${l.match.resort_name} [${l.match.match_type}] ${l.match.basis}`);
      for (const w of l.conditions!.warnings) console.log(`  WARNING ${w}`);
      for (const c of l.conditions!.comparisons) {
        console.log(`  ${c.verdict.toUpperCase().padEnd(16)} ${c.quantity}: dataset ${c.dataset.value ?? 'none'} (${c.dataset.field})`);
        for (const r of c.research) console.log(`      research ${r.value}  [${r.topic} ${r.as_of} conf ${r.confidence}] "${r.excerpt.slice(0, 100)}"`);
      }
    }
  } finally {
    wh.close();
  }
}

main().catch((err: unknown) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
});
