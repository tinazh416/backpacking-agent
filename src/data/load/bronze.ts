/**
 * Load one file into a bronze table, unchanged, as text.
 *
 * ELT: Extract and Load here, Transform later in SQL. A loader does not parse
 * a date, strip " cm", repair a name or drop a bad row. It copies every field
 * exactly as decoded and adds only load metadata:
 *
 *   source_file  path under data/raw, so a row can be found in its file again
 *   file_sha256  which exact bytes this row came from
 *   row_number   1-based data row in the file (the header is row 0)
 *   loaded_at    when this file was loaded, ISO-8601
 *   field_count  how many fields the record actually had. A ragged row is
 *                stored, not fixed: missing fields are NULL, extra ones are
 *                kept in extra_fields, and silver decides what that means.
 *
 * Idempotent by content: a file whose sha256 is already in bronze._load_log is
 * skipped. The file and its log row are written in one transaction, so a crash
 * cannot leave rows without a log entry (which would double them next run).
 */

import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { relative } from 'node:path';
import type { DuckDBConnection } from '@duckdb/node-api';
import { decode, parseCsv, type Encoding } from './csv.js';
import { query } from '../warehouse.js';

export interface BronzeSource {
  /** Short name used in the load log and the dataset cards. */
  source: string;
  table: string;
  encoding: Encoding;
  /** The header the file must have, in order, and the bronze column for each. */
  columns: { header: string; column: string }[];
}

export interface LoadResult {
  source_file: string;
  file_sha256: string;
  status: 'loaded' | 'skipped';
  rows: number;
}

const META_COLUMNS = `
  source_file VARCHAR NOT NULL,
  file_sha256 VARCHAR NOT NULL,
  row_number INTEGER NOT NULL,
  loaded_at VARCHAR NOT NULL,
  field_count INTEGER NOT NULL,
  extra_fields VARCHAR`;

export async function ensureBronze(conn: DuckDBConnection, sources: BronzeSource[]): Promise<void> {
  await conn.run('CREATE SCHEMA IF NOT EXISTS bronze');
  await conn.run(`CREATE TABLE IF NOT EXISTS bronze._load_log (
    source VARCHAR NOT NULL,
    source_file VARCHAR NOT NULL,
    file_sha256 VARCHAR NOT NULL PRIMARY KEY,
    rows_loaded INTEGER NOT NULL,
    loaded_at VARCHAR NOT NULL)`);
  for (const s of sources) {
    const cols = s.columns.map((c) => `${c.column} VARCHAR`).join(',\n  ');
    await conn.run(`CREATE TABLE IF NOT EXISTS bronze.${s.table} (\n  ${cols},${META_COLUMNS})`);
  }
}

export function sha256(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex');
}

export async function loadFile(
  conn: DuckDBConnection,
  src: BronzeSource,
  path: string,
  rawDir: string,
): Promise<LoadResult> {
  const bytes = readFileSync(path);
  const hash = sha256(bytes);
  const source_file = relative(rawDir, path);

  const seen = await query(conn, 'SELECT 1 FROM bronze._load_log WHERE file_sha256 = ?', [hash]);
  if (seen.length > 0) return { source_file, file_sha256: hash, status: 'skipped', rows: 0 };

  const records = parseCsv(decode(bytes, src.encoding));
  const header = records.shift() ?? [];
  checkHeader(src, header, source_file);

  const loaded_at = new Date().toISOString();
  const width = src.columns.length;
  await conn.run('BEGIN TRANSACTION');
  try {
    const app = await conn.createAppender(src.table, 'bronze');
    records.forEach((rec, i) => {
      for (let c = 0; c < width; c++) {
        if (c < rec.length) app.appendVarchar(rec[c]);
        else app.appendNull();
      }
      app.appendVarchar(source_file);
      app.appendVarchar(hash);
      app.appendInteger(i + 1);
      app.appendVarchar(loaded_at);
      app.appendInteger(rec.length);
      if (rec.length > width) app.appendVarchar(JSON.stringify(rec.slice(width)));
      else app.appendNull();
      app.endRow();
    });
    app.closeSync();
    await conn.run(
      'INSERT INTO bronze._load_log VALUES (?, ?, ?, ?, ?)',
      [src.source, source_file, hash, records.length, loaded_at],
    );
    await conn.run('COMMIT');
  } catch (err) {
    await conn.run('ROLLBACK');
    throw err;
  }
  return { source_file, file_sha256: hash, status: 'loaded', rows: records.length };
}

/**
 * The one check a loader makes: is this the file we think it is. A renamed or
 * reordered column would otherwise load silently into the wrong bronze column.
 */
function checkHeader(src: BronzeSource, header: string[], file: string): void {
  const want = src.columns.map((c) => c.header);
  const bad = want.findIndex((h, i) => header[i] !== h);
  if (bad >= 0 || header.length !== want.length) {
    const at = bad >= 0 ? bad : Math.min(header.length, want.length);
    throw new Error(
      `${file}: header column ${at + 1} is ${JSON.stringify(header[at] ?? null)}, expected ${JSON.stringify(want[at] ?? null)}. ` +
        `Nothing was loaded from this file. If the source changed shape, update the column list for ${src.source}.`,
    );
  }
}
