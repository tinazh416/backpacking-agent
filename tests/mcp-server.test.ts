/**
 * The MCP server, through a real MCP client, against the two committed trip
 * states. The warehouse is built from the synthetic Kaggle files in a temp
 * directory, so the data tools run everywhere, not only where data/raw is.
 *
 * Every tool is called on both trips, and every error path is checked for a
 * message that names what was missing and carries no stack trace.
 */

import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createServer, TOOLS } from '../src/mcp/create.js';
import { REPO_ROOT, type McpContext } from '../src/mcp/context.js';
import { openWarehouse } from '../src/data/warehouse.js';
import { loadAll } from '../src/data/load/index.js';
import { transform } from '../src/data/transform/run.js';
import { writeSyntheticRaw } from './helpers/synthetic-kaggle.js';

const FRENCH = 'trip-learn-french-and-ski';
const BAKER = 'trip-mount-baker';
const STATE_FILES = [FRENCH, BAKER].map((t) => join(REPO_ROOT, 'state', `${t}.json`));

let dir: string;
let client: Client;
let before: Buffer[];

async function connect(ctx: McpContext): Promise<Client> {
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await createServer(ctx).connect(serverSide);
  const c = new Client({ name: 'test', version: '1.0.0' });
  await c.connect(clientSide);
  return c;
}

async function call(name: string, args: Record<string, unknown> = {}, c = client) {
  const res = (await c.callTool({ name, arguments: args })) as { isError?: boolean; content: { text: string }[] };
  const text = res.content[0].text;
  return { isError: !!res.isError, text, json: res.isError ? null : JSON.parse(text) };
}

function expectCleanError(r: { isError: boolean; text: string }, mentions: RegExp) {
  expect(r.isError).toBe(true);
  expect(r.text).toMatch(mentions);
  expect(r.text).not.toMatch(/\n\s+at |ZodError|"code":/);
}

beforeAll(async () => {
  before = STATE_FILES.map((f) => readFileSync(f));
  dir = mkdtempSync(join(tmpdir(), 'mcp-'));
  writeSyntheticRaw(join(dir, 'raw'));
  const wh = await openWarehouse(join(dir, 'wh.duckdb'));
  await loadAll(wh.conn, join(dir, 'raw'));
  await transform(wh.conn, join(REPO_ROOT, 'sql'));
  wh.close();
  client = await connect({ stateDir: join(REPO_ROOT, 'state'), warehouseFile: join(dir, 'wh.duckdb'), sqlDir: join(REPO_ROOT, 'sql') });
});

afterAll(async () => {
  await client.close();
  rmSync(dir, { recursive: true, force: true });
});

describe('mcp server', () => {
  it('lists every tool, read-only', async () => {
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual(TOOLS.map((t) => t.name).sort());
    expect(tools.every((t) => t.annotations?.readOnlyHint === true)).toBe(true);
  });

  it('list_trips', async () => {
    const { json } = await call('list_trips');
    const byId = Object.fromEntries(json.map((t: { trip_id: string }) => [t.trip_id, t]));
    expect(byId[FRENCH]).toMatchObject({ duration_days: 42, legs: 6, has_plan: true });
    expect(byId[FRENCH].ski_legs).toEqual(['L2-val-thorens-ucpa', 'L3-tignes-ucpa', 'L6-chamonix-ucpa']);
    expect(byId[BAKER]).toMatchObject({ legs: 3, ski_legs: [] });
  });

  it('get_itinerary', async () => {
    expect((await call('get_itinerary', { tripId: FRENCH })).json.days).toHaveLength(42);
    expect((await call('get_itinerary', { tripId: BAKER })).json.legs.map((l: { leg_id: string }) => l.leg_id))
      .toEqual(['leg-1-approach', 'leg-2-summit', 'leg-3-descent']);
  });

  it('get_gaps carries disposition and basis', async () => {
    for (const trip of [FRENCH, BAKER]) {
      const { json } = await call('get_gaps', { tripId: trip });
      expect(json.written_by).toBe('L4');
      expect(json.gaps.length).toBeGreaterThan(0);
      for (const g of json.gaps) {
        expect(['buy_before', 'buy_en_route', 'rent', 'substitute', 'accept_risk']).toContain(g.disposition);
        expect(g).toHaveProperty('basis');
      }
    }
    const french = (await call('get_gaps', { tripId: FRENCH })).json.gaps;
    expect(french.some((g: { capability_needed: string }) => ['skis', 'ski_boots', 'ski_poles', 'lift_pass'].includes(g.capability_needed))).toBe(false);
  });

  it('get_coverage: grid and cell detail, with provided-on-site on the UCPA legs', async () => {
    const grid = (await call('get_coverage', { tripId: FRENCH })).json;
    expect(grid.anomalies).toEqual([]);
    const skis = grid.slots.find((s: { slot: string }) => s.slot === 'skis');
    expect(Object.values(skis.days).every((v) => v === 'provided_on_site')).toBe(true);
    const cell = (await call('get_coverage', { tripId: FRENCH, slot: 'skis', dayId: 'd08' })).json.cells[0];
    expect(cell).toMatchObject({ status: 'provided_on_site', leg_id: 'L2-val-thorens-ucpa' });
    expect(cell.need_written_by.stage).toBe('L1');

    const baker = (await call('get_coverage', { tripId: BAKER, slot: 'crampons' })).json.cells;
    expect(baker.every((c: { status: string; need_written_by: { stage: string } }) => c.status === 'gap' && c.need_written_by.stage === 'L3')).toBe(true);
  });

  it('get_research: index, then findings newest first with older still listed', async () => {
    expect((await call('get_research', { tripId: BAKER })).json.index.length).toBeGreaterThan(0);
    const { json } = await call('get_research', { tripId: FRENCH, legId: 'L2-val-thorens-ucpa', topic: 'conditions:temperature' });
    expect(json.records.map((r: { as_of: string }) => r.as_of)).toEqual(['2026-09-16', '2026-09-11']);
    expect(json.records[0].findings[0]).toHaveProperty('confidence');
    const baker = (await call('get_research', { tripId: BAKER, topic: 'logistics' })).json;
    expect(baker.records.length).toBeGreaterThan(0);
  });

  it('get_lineage: trip keys and warehouse tables', async () => {
    expect((await call('get_lineage', { key: `TRIP#${FRENCH}#PROFILE` })).json).toMatchObject({ written_by: 'L3', lifecycle: 'regenerable' });
    expect((await call('get_lineage', { key: `TRIP#${BAKER}#MATCH` })).json).toMatchObject({ written_by: 'L4' });
    const t = (await call('get_lineage', { key: 'gold.fact_snowfall_daily' })).json;
    expect(t.written_by).toBe('sql/gold/30_fact_snowfall_daily.sql');
    expect(t.reads).toContain('silver.snowfall_daily');
  });

  it('get_conditions: dataset, research and verdicts side by side', async () => {
    const { json } = await call('get_conditions', { tripId: FRENCH, legId: 'L2-val-thorens-ucpa' });
    expect(json.resort_match).toMatchObject({ status: 'matched', resort_id: 74 });
    expect(json.dataset.snow_cover.length).toBeGreaterThan(0);
    expect(json.research.length).toBeGreaterThan(0);
    const byQ = Object.fromEntries(json.comparisons.map((c: { quantity: string; verdict: string; why: string }) => [c.quantity, c]));
    expect(byQ['base elevation (m)']).toMatchObject({ verdict: 'not_comparable', why: 'ski area lowest lift vs village elevation' });
    expect(byQ['top elevation (m)'].verdict).toBe('agree');
    expect(json.disagreements.map((d: { quantity: string }) => d.quantity)).not.toContain('base elevation (m)');
    expect(json.not_comparable.map((d: { quantity: string }) => d.quantity)).toEqual(['base elevation (m)']);

    const cham = (await call('get_conditions', { tripId: FRENCH, legId: 'L6-chamonix-ucpa' })).json;
    expect(cham.resort_match.status).toBe('unresolved');
    expect(cham.dataset).toBeNull();

    expectCleanError(await call('get_conditions', { tripId: BAKER, legId: 'leg-2-summit' }), /no lift-served ski day/);
  });

  it('get_snow_exposure: no snow line without data for the leg\'s months, and a plain error for a non-ski leg', async () => {
    // The synthetic snow.csv has Jan and Feb only; the Val Thorens leg is Nov and Dec.
    const { json } = await call('get_snow_exposure', { tripId: FRENCH, legId: 'L2-val-thorens-ucpa' });
    expect(json.resort.resort_id).toBe(74);
    expect(json.snow_line).toEqual([]);
    expect(json.no_finding_because.join(' ')).toMatch(/Nov: no reported base depth and no snow-cover row/);
    expect(json.days.every((d: { on_snow: string }) => d.on_snow === 'unknown' || d.on_snow === 'yes')).toBe(true);
    expectCleanError(await call('get_snow_exposure', { tripId: BAKER, legId: 'leg-2-summit' }), /no lift-served ski day/);
  });

  it('get_data_quality: card and counts', async () => {
    const { json } = await call('get_data_quality', { source: 'resort-daily-snowfall' });
    expect(json.sources[0].local_only).toBe(true);
    expect(json.sources[0].card).toContain('LOCAL USE ONLY');
    expect(json.sources[0].quarantine_counts).toContainEqual({ rule: 'base_depth_out_of_range', action: 'value_nulled', rows: 1 });
    expect((await call('get_data_quality')).json.sources).toHaveLength(2);
  });

  it('get_ontology: classes, relationships and the code\'s vocabularies', async () => {
    const { json } = await call('get_ontology');
    expect(json.classes.map((c: { class: string }) => c.class)).toEqual(expect.arrayContaining(['Trip', 'Leg', 'Day', 'Resort', 'GridCell', 'Observation', 'Source', 'QualityIssue']));
    expect(json.relationships).toContainEqual(expect.objectContaining({ property: 'satisfies', from: 'Item', to: 'CapabilitySlot' }));
    expect(json.vocabularies.ActivityType).toContain('ski_resort_day_beginner');
    expect(json.competency_questions).toHaveLength(5);
  });

  it('names what was missing, with no stack trace', async () => {
    expectCleanError(await call('get_itinerary', {}), /tripId is missing.*list_trips/);
    expectCleanError(await call('get_itinerary', { tripId: 42 }), /tripId is missing/);
    expectCleanError(await call('get_itinerary', { tripId: 'no-such-trip' }), /No trip "no-such-trip"/);
    expectCleanError(await call('get_itinerary', { tripId: '../package' }), /not a trip id/);
    expectCleanError(await call('get_research', { tripId: FRENCH, legId: 'L9' }), /Leg "L9" is not on trip/);
    expectCleanError(await call('get_coverage', { tripId: FRENCH, slot: 'jetpack' }), /Slot "jetpack" has no coverage/);
    expectCleanError(await call('get_lineage', { key: 'TRIP#trip-mount-baker#NOPE' }), /No record "TRIP#trip-mount-baker#NOPE"/);
    expectCleanError(await call('get_data_quality', { source: 'weather' }), /No source "weather"/);
  });

  it('says how to build the warehouse when it is missing', async () => {
    const bare = await connect({ stateDir: join(REPO_ROOT, 'state'), warehouseFile: join(dir, 'missing.duckdb'), sqlDir: join(REPO_ROOT, 'sql') });
    expectCleanError(await call('get_data_quality', {}, bare), /npm run data:load && npm run data:transform/);
    await bare.close();
  });

  it('leaves state/ byte-identical', () => {
    STATE_FILES.forEach((f, i) => expect(readFileSync(f).equals(before[i])).toBe(true));
  });
});

describe('npm run mcp over stdio', () => {
  it('starts from another working directory and answers list_trips', async () => {
    const transport = new StdioClientTransport({
      command: join(REPO_ROOT, 'node_modules/.bin/tsx'),
      args: [join(REPO_ROOT, 'src/mcp/server.ts')],
      cwd: tmpdir(),
      stderr: 'ignore',
    });
    const c = new Client({ name: 'stdio-test', version: '1.0.0' });
    await c.connect(transport);
    const r = await call('list_trips', {}, c);
    expect(r.json.map((t: { trip_id: string }) => t.trip_id)).toContain(FRENCH);
    await c.close();
  }, 30_000);
});
