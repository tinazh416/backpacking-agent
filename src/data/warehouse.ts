/**
 * The DuckDB warehouse file. One place that knows where it is and how to open it.
 *
 * Read-only opens are for everything that serves data (the MCP server, the
 * pages). Only the load and transform scripts open it writable.
 */

import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { DuckDBInstance, type DuckDBConnection } from '@duckdb/node-api';

export const WAREHOUSE_DIR = 'data/warehouse';
export const WAREHOUSE_FILE = `${WAREHOUSE_DIR}/snow.duckdb`;
export const RAW_DIR = 'data/raw';

export interface Warehouse {
  conn: DuckDBConnection;
  close(): void;
}

export async function openWarehouse(file = WAREHOUSE_FILE, readOnly = false): Promise<Warehouse> {
  if (!readOnly) mkdirSync(dirname(file), { recursive: true });
  const instance = await DuckDBInstance.create(
    file,
    readOnly ? { access_mode: 'READ_ONLY' } : {},
  );
  const conn = await instance.connect();
  return {
    conn,
    close() {
      conn.closeSync();
      instance.closeSync();
    },
  };
}

/** Rows of a query as plain JS objects. Small results only. */
export async function query<T = Record<string, unknown>>(
  conn: DuckDBConnection,
  sql: string,
  values?: unknown[],
): Promise<T[]> {
  const reader = await conn.runAndReadAll(sql, values as never);
  return reader.getRowObjectsJS() as T[];
}
