/**
 * The ontology formalizes what exists and adds nothing.
 *
 * - The vocabulary in travel.ttl is exactly the vocabulary in src/types.ts.
 * - Every class and property an export uses is declared in travel.ttl.
 * - Each competency question returns the answer written in its comment.
 */

import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ACTIVITY_TYPES, CLIMATE_BANDS, EQUIPMENT_SLOTS } from '../src/types.js';
import { renderVocabulary, BEGIN, END } from '../src/ontology/vocab.js';
import { exportTrip } from '../src/ontology/export.js';
import { ONTOLOGY_FILE, QUERIES_DIR, expectedRows, listQueries, runQuery, storeFor, type Row } from '../src/ontology/sparql.js';
import { describeOntology } from '../src/ontology/describe.js';
import { WAREHOUSE_FILE, openWarehouse, type Warehouse } from '../src/data/warehouse.js';
import { loadAll } from '../src/data/load/index.js';
import { transform } from '../src/data/transform/run.js';
import { writeSyntheticRaw } from './helpers/synthetic-kaggle.js';

const FRENCH = 'trip-learn-french-and-ski';
const TR = 'urn:backpacking-agent:travel#';

describe('vocabulary', () => {
  it('travel.ttl carries exactly the generated vocabulary (run npm run ontology:vocab if not)', () => {
    const ttl = readFileSync(ONTOLOGY_FILE, 'utf8');
    expect(ttl.slice(ttl.indexOf(BEGIN), ttl.indexOf(END) + END.length)).toBe(renderVocabulary());
  });

  it('names every value in the code and no other', () => {
    const v = describeOntology().vocabularies;
    expect(v.ActivityType).toEqual([...ACTIVITY_TYPES].sort());
    expect(v.ClimateBand).toEqual([...CLIMATE_BANDS].sort());
    expect(v.CapabilitySlot).toEqual([...EQUIPMENT_SLOTS].sort());
  });
});

describe('instance export', () => {
  let dir: string;
  let wh: Warehouse;
  let ttl: string;
  const stateBefore = readFileSync(`state/${FRENCH}.json`);

  beforeAll(async () => {
    dir = mkdtempSync(join(tmpdir(), 'onto-'));
    writeSyntheticRaw(join(dir, 'raw'));
    wh = await openWarehouse(join(dir, 'wh.duckdb'));
    await loadAll(wh.conn, join(dir, 'raw'));
    await transform(wh.conn);
    ttl = await exportTrip(wh.conn, FRENCH);
  });

  afterAll(() => {
    wh.close();
    rmSync(dir, { recursive: true, force: true });
  });

  it('parses, and uses only classes and properties travel.ttl declares', () => {
    const store = storeFor(ttl);
    const used = runQuery(store, `SELECT DISTINCT ?t WHERE {
      { ?s ?t ?o } UNION { ?s a ?t } FILTER (STRSTARTS(STR(?t), "${TR}")) }`).map((r) => r.t);
    const declared = new Set(runQuery(storeFor(), `PREFIX owl: <http://www.w3.org/2002/07/owl#>
      SELECT ?t WHERE { VALUES ?k { owl:Class owl:ObjectProperty owl:DatatypeProperty } ?t a ?k }`).map((r) => r.t));
    expect(used.filter((t) => !declared.has(t))).toEqual([]);
    expect(used.length).toBeGreaterThan(30);
  });

  it('carries the resort side: Val Thorens, its snow cover, and the base-elevation comparison', () => {
    const rows = runQuery(storeFor(ttl), `PREFIX tr: <${TR}>
      SELECT ?resort ?months ?verdict WHERE {
        ?l tr:legId "L2-val-thorens-ucpa" ; tr:atResort ?r . ?r tr:resortId ?resort ; tr:inGridCell ?cell .
        { SELECT ?cell (COUNT(?o) AS ?months) WHERE { ?o tr:ofGridCell ?cell } GROUP BY ?cell }
        ?c tr:forLeg ?l ; tr:quantity "base elevation (m)" ; tr:verdict ?verdict .
      }`);
    expect(rows).toEqual([{ resort: '74', months: '2', verdict: 'not_comparable' }]);
  });

  it('exports the trip side without a warehouse, and never writes to state/', async () => {
    const tripOnly = await exportTrip(null, 'trip-mount-baker');
    expect(storeFor(tripOnly).size).toBeGreaterThan(storeFor().size);
    expect(tripOnly).not.toContain('tr:atResort');
    expect(readFileSync(`state/${FRENCH}.json`).equals(stateBefore)).toBe(true);
  });
});

const normalize = (rows: Row[], cols: string[]) => rows.map((r) => Object.fromEntries(cols.map((c) => [c, r[c] ?? ''])));

describe('competency questions answer what their comments say', () => {
  it('has five questions, each with an expected answer for the French trip', () => {
    const qs = listQueries();
    expect(qs).toHaveLength(5);
    for (const q of qs) expect(expectedRows(readFileSync(join(QUERIES_DIR, q), 'utf8'), FRENCH)).not.toBeNull();
  });

  it('trip-only questions (01, 05) match, with or without a warehouse', async () => {
    const store = storeFor(await exportTrip(null, FRENCH));
    for (const q of ['01-ski-days-unmet-capability.rq', '05-research-superseded-but-kept.rq']) {
      const sparql = readFileSync(join(QUERIES_DIR, q), 'utf8');
      const want = expectedRows(sparql, FRENCH)!;
      expect(normalize(runQuery(store, sparql), Object.keys(want[0] ?? {})), q).toEqual(want);
    }
  });

  it.skipIf(!existsSync(WAREHOUSE_FILE))('all five match on the real warehouse', async () => {
    const wh = await openWarehouse(WAREHOUSE_FILE, true);
    const store = storeFor(await exportTrip(wh.conn, FRENCH));
    wh.close();
    for (const q of listQueries()) {
      const sparql = readFileSync(join(QUERIES_DIR, q), 'utf8');
      const want = expectedRows(sparql, FRENCH)!;
      const cols = want.length ? Object.keys(want[0]) : [];
      expect(normalize(runQuery(store, sparql), cols), q).toEqual(want);
    }
  });
});
