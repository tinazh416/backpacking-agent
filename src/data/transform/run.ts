/**
 * Run the SQL transforms in order: seeds, then sql/silver, then sql/gold, then
 * the assertions in sql/tests. The dbt pattern without dbt: models are plain
 * SQL files, run by filename order, and a test is a query that returns the
 * rows that break it.
 */

import { mkdirSync, readFileSync, readdirSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import type { DuckDBConnection } from '@duckdb/node-api';
import { query } from '../warehouse.js';

export interface TestResult {
  test: string;
  failures: number;
  sample: Record<string, unknown>[];
}

const sqlFiles = (dir: string) =>
  readdirSync(dir).filter((f) => f.endsWith('.sql')).sort().map((f) => join(dir, f));

const lit = (s: string) => `'${s.replaceAll("'", "''")}'`;

/** Small committed reference tables (sql/seeds/*.csv), loaded as text. */
export async function loadSeeds(conn: DuckDBConnection, dir: string): Promise<void> {
  await conn.run('DROP SCHEMA IF EXISTS seeds CASCADE; CREATE SCHEMA seeds;');
  for (const f of readdirSync(dir).filter((f) => f.endsWith('.csv')).sort()) {
    const table = basename(f, '.csv');
    await conn.run(
      `CREATE TABLE seeds.${table} AS SELECT * FROM read_csv(${lit(resolve(dir, f))}, header = true, all_varchar = true)`,
    );
  }
}

export async function runSqlDir(conn: DuckDBConnection, dir: string): Promise<string[]> {
  const ran: string[] = [];
  for (const file of sqlFiles(dir)) {
    try {
      await conn.run(readFileSync(file, 'utf8'));
    } catch (err) {
      throw new Error(`${file}: ${err instanceof Error ? err.message : String(err)}`);
    }
    ran.push(file);
  }
  return ran;
}

export async function runTests(conn: DuckDBConnection, dir: string): Promise<TestResult[]> {
  const results: TestResult[] = [];
  for (const file of sqlFiles(dir)) {
    const sql = readFileSync(file, 'utf8').trim().replace(/;$/, '');
    const rows = await query(conn, `SELECT * FROM (${sql}) LIMIT 5`);
    const [{ n }] = await query<{ n: number }>(conn, `SELECT count(*)::INTEGER AS n FROM (${sql})`);
    results.push({ test: basename(file, '.sql'), failures: n, sample: rows });
  }
  return results;
}

/** Every silver and gold table as Parquet, one file each. */
export async function exportParquet(conn: DuckDBConnection, outDir: string): Promise<string[]> {
  const tables = await query<{ schema_name: string; table_name: string }>(
    conn,
    "SELECT schema_name, table_name FROM duckdb_tables() WHERE schema_name IN ('silver','gold') ORDER BY ALL",
  );
  const written: string[] = [];
  for (const { schema_name, table_name } of tables) {
    const dir = join(outDir, schema_name);
    mkdirSync(dir, { recursive: true });
    const file = join(dir, `${table_name}.parquet`);
    await conn.run(`COPY ${schema_name}.${table_name} TO ${lit(resolve(file))} (FORMAT parquet)`);
    written.push(file);
  }
  return written;
}

export async function transform(
  conn: DuckDBConnection,
  sqlDir = 'sql',
): Promise<{ ran: string[]; tests: TestResult[] }> {
  await loadSeeds(conn, join(sqlDir, 'seeds'));
  const ran = [
    ...(await runSqlDir(conn, join(sqlDir, 'silver'))),
    ...(await runSqlDir(conn, join(sqlDir, 'gold'))),
  ];
  return { ran, tests: await runTests(conn, join(sqlDir, 'tests')) };
}
