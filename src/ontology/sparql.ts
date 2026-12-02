/**
 * Load the ontology plus instance triples into an in-memory oxigraph store and
 * run SPARQL over it. Rows come back as plain strings, which is what the
 * expected answers in the query files are written in.
 */

import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import oxigraph from 'oxigraph';

export const ONTOLOGY_DIR = join(import.meta.dirname, '../../ontology');
export const ONTOLOGY_FILE = join(ONTOLOGY_DIR, 'travel.ttl');
export const QUERIES_DIR = join(ONTOLOGY_DIR, 'queries');

export function storeFor(instances?: string): oxigraph.Store {
  const store = new oxigraph.Store();
  store.load(readFileSync(ONTOLOGY_FILE, 'utf8'), { format: 'text/turtle' });
  if (instances) store.load(instances, { format: 'text/turtle' });
  return store;
}

export function listQueries(): string[] {
  return readdirSync(QUERIES_DIR).filter((f) => f.endsWith('.rq')).sort();
}

export type Row = Record<string, string>;

export function runQuery(store: oxigraph.Store, sparql: string): Row[] {
  const res = store.query(sparql);
  if (!Array.isArray(res)) throw new Error('expected a SELECT query');
  return (res as Map<string, oxigraph.Term>[]).map((b) =>
    Object.fromEntries([...b.entries()].map(([k, v]) => [k, v.value])));
}

/**
 * The expected answer written in a query file's comment:
 *   # EXPECT trip-learn-french-and-ski
 *   # | leg | n |
 *   # | L2-val-thorens-ucpa | 3 |
 * A block with only the header row expects no rows.
 */
export function expectedRows(sparql: string, tripId: string): Row[] | null {
  const lines = sparql.split('\n');
  const at = lines.findIndex((l) => l.trim() === `# EXPECT ${tripId}`);
  if (at < 0) return null;
  const table: string[][] = [];
  for (const l of lines.slice(at + 1)) {
    const m = /^#\s*\|(.*)\|\s*$/.exec(l);
    if (!m) break;
    table.push(m[1].split('|').map((c) => c.trim()));
  }
  const [header, ...rows] = table;
  return rows.map((r) => Object.fromEntries(header.map((h, i) => [h, r[i]])));
}
