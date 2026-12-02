/**
 * Extract and load: copy every raw Kaggle file into bronze, unchanged.
 *
 *   npm run data:load
 *
 * Safe to re-run: files already loaded (by sha256) are skipped. Calls no
 * model and touches nothing under state/.
 */

import { existsSync } from 'node:fs';
import { RAW_DIR, WAREHOUSE_FILE, openWarehouse } from '../src/data/warehouse.js';
import { loadAll } from '../src/data/load/index.js';

async function main(): Promise<void> {
  if (!existsSync(`${RAW_DIR}/kaggle`)) {
    console.error(`${RAW_DIR}/kaggle is missing. Unzip the Kaggle archives first (data/SOURCES.md says where each goes).`);
    process.exit(1);
  }
  const wh = await openWarehouse(WAREHOUSE_FILE);
  try {
    const results = await loadAll(wh.conn, RAW_DIR);
    for (const r of results) {
      const what = r.status === 'loaded' ? `loaded ${r.rows} rows` : 'skipped, already loaded';
      console.log(`${r.source_file}: ${what} (sha256 ${r.file_sha256.slice(0, 12)})`);
    }
  } finally {
    wh.close();
  }
}

main().catch((err: unknown) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
});
