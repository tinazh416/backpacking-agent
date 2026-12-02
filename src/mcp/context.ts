/**
 * Where the MCP server reads from, and how its errors look.
 *
 * Paths resolve from the repository root, not the working directory: Claude
 * Desktop starts servers from an arbitrary cwd, and a relative "state" would
 * then point nowhere and report every trip missing.
 */

import { existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { openWarehouse, query, type Warehouse } from '../data/warehouse.js';

export const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');

export interface McpContext {
  stateDir: string;
  warehouseFile: string;
  sqlDir: string;
}

export function defaultContext(): McpContext {
  return {
    stateDir: process.env.MCP_STATE_DIR ?? join(REPO_ROOT, 'state'),
    warehouseFile: process.env.MCP_WAREHOUSE ?? join(REPO_ROOT, 'data/warehouse/snow.duckdb'),
    sqlDir: join(REPO_ROOT, 'sql'),
  };
}

/** An error whose message is the whole answer: what was missing and what to do. Never a stack. */
export class ToolError extends Error {}

export function requireString(args: Record<string, unknown>, name: string, hint: string): string {
  const v = args[name];
  if (typeof v !== 'string' || v.trim() === '') throw new ToolError(`${name} is missing. ${hint}`);
  return v.trim();
}

export function optionalString(args: Record<string, unknown>, name: string): string | undefined {
  const v = args[name];
  return typeof v === 'string' && v.trim() !== '' ? v.trim() : undefined;
}

/** A trip id names a file under the state directory, so it may not carry a path. */
export function requireTripId(ctx: McpContext, args: Record<string, unknown>): string {
  const id = requireString(args, 'tripId', 'Call list_trips to see the trip ids.');
  if (!/^[A-Za-z0-9_-]+$/.test(id)) throw new ToolError(`tripId "${id}" is not a trip id: letters, digits, "-" and "_" only.`);
  if (!existsSync(join(ctx.stateDir, `${id}.json`))) {
    throw new ToolError(`No trip "${id}" in ${ctx.stateDir}. Call list_trips to see the trip ids.`);
  }
  return id;
}

/**
 * Open the warehouse read-only for one call and close it after. Holding it
 * open would hold DuckDB's file lock, and `npm run data:transform` could not
 * run while Claude Desktop had the server up.
 */
export async function withWarehouse<T>(ctx: McpContext, fn: (wh: Warehouse) => Promise<T>): Promise<T> {
  if (!existsSync(ctx.warehouseFile)) {
    throw new ToolError(`The warehouse is not built (${ctx.warehouseFile} is missing). Run: npm run data:load && npm run data:transform`);
  }
  let wh: Warehouse;
  try {
    wh = await openWarehouse(ctx.warehouseFile, true);
  } catch (err) {
    throw new ToolError(`The warehouse could not be opened read-only, probably because a load or transform is writing to it. Try again when it finishes. (${firstLine(err)})`);
  }
  try {
    const gold = await query(wh.conn, "SELECT 1 FROM duckdb_tables() WHERE schema_name = 'gold' LIMIT 1");
    if (gold.length === 0) throw new ToolError('The warehouse has no gold tables yet. Run: npm run data:transform');
    return await fn(wh);
  } finally {
    wh.close();
  }
}

export function firstLine(err: unknown): string {
  return (err instanceof Error ? err.message : String(err)).split('\n')[0];
}
