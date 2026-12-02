/**
 * The ontology's three jobs.
 *
 *   npm run ontology:vocab               regenerate the vocabulary section of ontology/travel.ttl from src/types.ts
 *   npm run ontology:export <tripId>     write one trip as instance triples to data/warehouse/rdf/<tripId>.ttl
 *   npm run ontology:query <tripId> [q]  run ontology/queries/*.rq (or one of them) over travel.ttl + that trip
 *
 * Reads state/ and the warehouse read-only. The instance file is gitignored:
 * it can carry values from the unknown-license source.
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { WAREHOUSE_FILE, openWarehouse } from '../src/data/warehouse.js';
import { exportTrip } from '../src/ontology/export.js';
import { withVocabulary } from '../src/ontology/vocab.js';
import { ONTOLOGY_FILE, QUERIES_DIR, listQueries, runQuery, storeFor } from '../src/ontology/sparql.js';

async function main(): Promise<void> {
  const [cmd, tripId, only] = process.argv.slice(2);
  if (cmd === 'vocab') {
    writeFileSync(ONTOLOGY_FILE, withVocabulary(readFileSync(ONTOLOGY_FILE, 'utf8')));
    console.log(`regenerated the vocabulary in ${ONTOLOGY_FILE}`);
    return;
  }
  if (!tripId) throw new Error(`usage: npm run ontology:${cmd ?? 'export'} <tripId>`);
  const wh = existsSync(WAREHOUSE_FILE) ? await openWarehouse(WAREHOUSE_FILE, true) : null;
  if (!wh) console.error('no warehouse: exporting the trip side only');
  try {
    const ttl = await exportTrip(wh?.conn ?? null, tripId);
    if (cmd === 'export') {
      mkdirSync('data/warehouse/rdf', { recursive: true });
      const file = `data/warehouse/rdf/${tripId}.ttl`;
      writeFileSync(file, ttl);
      console.log(`wrote ${file} (${storeFor(ttl).size} triples with the ontology)`);
      return;
    }
    const store = storeFor(ttl);
    for (const q of listQueries().filter((f) => !only || f.includes(only))) {
      const rows = runQuery(store, readFileSync(`${QUERIES_DIR}/${q}`, 'utf8'));
      console.log(`\n${q}: ${rows.length} rows`);
      for (const r of rows) console.log('  ' + Object.entries(r).map(([k, v]) => `${k}=${v}`).join('  '));
    }
  } finally {
    wh?.close();
  }
}

main().catch((err: unknown) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
});
