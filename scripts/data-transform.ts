/**
 * Transform bronze into silver and gold, check it, export Parquet, write the
 * dataset cards.
 *
 *   npm run data:transform
 *
 * Exits non-zero if any sql/tests assertion fails. Calls no model and touches
 * nothing under state/.
 */

import { WAREHOUSE_DIR, WAREHOUSE_FILE, openWarehouse, query } from '../src/data/warehouse.js';
import { exportParquet, transform } from '../src/data/transform/run.js';
import { writeCards } from '../src/data/cards.js';

async function main(): Promise<void> {
  const wh = await openWarehouse(WAREHOUSE_FILE);
  try {
    const { ran, tests } = await transform(wh.conn);
    console.log(`ran ${ran.length} SQL files`);
    const parquet = await exportParquet(wh.conn, WAREHOUSE_DIR);
    console.log(`wrote ${parquet.length} Parquet files under ${WAREHOUSE_DIR}/`);
    for (const c of await writeCards(wh.conn)) console.log(`wrote ${c}`);

    console.log('\ndata quality:');
    for (const r of await query<{ source: string; rule: string; action: string; rows: number }>(
      wh.conn, 'SELECT * FROM gold.data_quality_summary')) {
      console.log(`  ${r.source}  ${r.rule}  ${r.action}  ${r.rows}`);
    }

    console.log('\ntests:');
    for (const t of tests) console.log(`  ${t.failures === 0 ? 'pass' : 'FAIL'}  ${t.test}${t.failures ? ` (${t.failures} rows)` : ''}`);
    const failed = tests.filter((t) => t.failures > 0);
    if (failed.length) {
      for (const t of failed) console.error(`\n${t.test}: first rows\n${JSON.stringify(t.sample, null, 2)}`);
      process.exit(1);
    }
  } finally {
    wh.close();
  }
}

main().catch((err: unknown) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
});
