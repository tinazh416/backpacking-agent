/**
 * "Am I ready?" -- one function, three outputs. The panel, the checklist
 * export and get_readiness must list the same items, because they read the
 * same Readiness object.
 */

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { readinessFor, type Readiness } from '../src/data/readiness.js';
import { readinessCsv, readinessMarkdown, CSV_HEADER } from '../src/data/readiness-export.js';
import { ReadinessPanel } from '../app/trips/[tripId]/readiness-panel.js';
import { createServer, READINESS_PROMPT } from '../src/mcp/create.js';
import { REPO_ROOT } from '../src/mcp/context.js';
import { TripStore } from '../src/store/store.js';
import { dayKey, legKey, matchKey, metaKey, profileKey, requirementKey } from '../src/store/keys.js';
import { openWarehouse } from '../src/data/warehouse.js';
import { loadAll } from '../src/data/load/index.js';
import { transform } from '../src/data/transform/run.js';
import { writeSyntheticRaw } from './helpers/synthetic-kaggle.js';
import { parseCsv } from '../src/data/load/csv.js';

const FRENCH = 'trip-learn-french-and-ski';
const STATE = join(REPO_ROOT, 'state');
let dir: string;
let wh: string;

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), 'ready-'));
  writeSyntheticRaw(join(dir, 'raw'));
  wh = join(dir, 'wh.duckdb');
  const w = await openWarehouse(wh);
  await loadAll(w.conn, join(dir, 'raw'));
  await transform(w.conn, join(REPO_ROOT, 'sql'));
  w.close();
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));

/** A one-leg city trip whose only need is everyday tops on two days. */
function smallTrip(id: string, opts: { owned: boolean; confidence: number }): string {
  const sd = join(dir, `state-${id}`);
  const s = new TripStore(id, sd);
  s.put(metaKey(id), { trip_id: id, name: 'Small trip', start_date: '2027-03-01', duration_days: 2 }, 'test');
  s.put(legKey(id, 'L1'), { leg_id: 'L1', trip_id: id, location: 'Lyon, France', start_date: '2027-03-01', duration_days: 2, role: 'city', accommodation: 'flat', climate_band: 'continental', laundry_access: 'none', carry_mode: 'base', equipment_provided_on_site: [], daily_load: 'none' }, 'test');
  for (const [n, date] of ['2027-03-01', '2027-03-02'].entries()) {
    s.put(dayKey(id, 'L1', `d0${n + 1}`), { day_id: `d0${n + 1}`, leg_id: 'L1', date, activity_type: ['city'], elevation_band: 'lowland', exposure: 'mixed' }, 'test');
  }
  s.put(profileKey(id), ['d01', 'd02'].map((d) => ({ day_id: d, capability_needed: 'everyday_top', necessity: 'required', rationale: 'walking the city', confidence: opts.confidence })), 'L3');
  s.put(requirementKey(id, 'everyday_top'), { trip_id: id, slot_role: 'everyday_top', qty_required: 2, basis: 'laundry-cycle', rationale: 'two days, no laundry', confidence: opts.confidence }, 'L4');
  s.put(matchKey(id), opts.owned
    ? { matches: [{ capability_needed: 'everyday_top', item_id: 'tshirt', match_score: 1, rationale: 'covers it' }], gaps: [] }
    : { matches: [], gaps: [{ trip_id: id, capability_needed: 'everyday_top', recommendation: 'buy_en_route', reasoning: 'easy to buy', shortfall: 2, required: 2, sourcing_window: 'L1' }] }, 'L4');
  s.flush();
  return sd;
}

describe('one function, three outputs', () => {
  let r: Readiness;
  beforeAll(async () => {
    r = await readinessFor(FRENCH, STATE, wh);
  });

  it('the panel lists every item to get and to top up', () => {
    const html = renderToStaticMarkup(createElement(ReadinessPanel, { r }));
    expect(r.buy.length).toBeGreaterThan(0);
    for (const i of [...r.buy, ...r.short]) expect(html).toContain(i.display);
    expect(html).toContain(r.verdict);
    expect(html).toContain(`/api/trips/${FRENCH}/readiness?format=md`);
  });

  it('the Markdown and CSV exports list exactly the same items', () => {
    const md = readinessMarkdown(r);
    for (const i of [...r.buy, ...r.short]) expect(md).toContain(`- [ ] **${i.display}**`);
    expect((md.match(/- \[ \] /g) ?? []).length).toBe(r.buy.length + r.short.length);
    const rows = parseCsv(readinessCsv(r)); // the loader's own CSV reader: quoted commas stay in their cell
    expect(rows[0]).toEqual(CSV_HEADER);
    expect(rows.slice(1).map((row) => row[3])).toEqual([...r.buy, ...r.short].map((i) => i.slot));
    expect(rows.slice(1).every((row) => row.length === CSV_HEADER.length)).toBe(true);
  });

  it('get_readiness returns the same object, and the prompt asks for it first', async () => {
    const [a, b] = InMemoryTransport.createLinkedPair();
    await createServer({ stateDir: STATE, warehouseFile: wh, sqlDir: join(REPO_ROOT, 'sql') }).connect(b);
    const c = new Client({ name: 't', version: '1' });
    await c.connect(a);
    try {
      const res = (await c.callTool({ name: 'get_readiness', arguments: { tripId: FRENCH } })) as { content: { text: string }[] };
      expect(JSON.parse(res.content[0].text)).toEqual(JSON.parse(JSON.stringify(r)));
      const { prompts } = await c.listPrompts();
      const p = prompts.find((x) => x.name === 'trip-readiness')!;
      expect(p.arguments?.map((x) => x.name)).toEqual(['tripId']);
      const got = await c.getPrompt({ name: 'trip-readiness', arguments: { tripId: FRENCH } });
      const text = (got.messages[0].content as { text: string }).text;
      expect(text).toBe(READINESS_PROMPT.text(FRENCH));
      expect(text).toMatch(/Use get_readiness first, then get_conditions or get_data_quality only if/);
    } finally {
      await c.close();
    }
  });
});

describe('verdicts', () => {
  it('says ready when every need is covered', async () => {
    const sd = smallTrip('trip-ready', { owned: true, confidence: 0.9 });
    const r = await readinessFor('trip-ready', sd, wh);
    expect(r).toMatchObject({ ready: true, open_gaps: 0, buy: [], short: [] });
    expect(r.verdict).toMatch(/^Ready/);
    expect(r.caveats.map((c) => c.line).join(' ')).toMatch(/no snow conditions data apply/);
    expect(readinessCsv(r).trim().split('\n')).toHaveLength(1);
  });

  it('says not ready, and flags the item, when it rests on a low-confidence need', async () => {
    const sd = smallTrip('trip-low', { owned: false, confidence: 0.4 });
    const r = await readinessFor('trip-low', sd, wh);
    expect(r.ready).toBe(false);
    expect(r.buy).toHaveLength(1);
    expect(r.buy[0]).toMatchObject({ slot: 'everyday_top', where: 'there', buy_on: 'in Lyon', low_confidence: true, basis: 'laundry-cycle' });
    expect(r.confidence.join(' ')).toMatch(/Everyday top: L3 gave the need low confidence on 2 of 2 days/);
    expect(readinessMarkdown(r)).toMatch(/Low confidence/);
    expect(renderToStaticMarkup(createElement(ReadinessPanel, { r }))).toMatch(/low confidence/);
  });

  it('says the warehouse is missing rather than leaving conditions out silently', async () => {
    const r = await readinessFor(FRENCH, STATE, join(dir, 'no-such.duckdb'));
    expect(r.caveats[0].line).toMatch(/warehouse is not built/);
    expect(r.unresolved.some((u) => u.kind === 'resort')).toBe(false);
  });
});

describe('unresolved resorts', () => {
  it('lists Chamonix as unresolved, and never as a matched leg with conditions', async () => {
    const r = await readinessFor(FRENCH, STATE, wh);
    const resort = r.unresolved.filter((u) => u.kind === 'resort');
    expect(resort.map((u) => u.leg_id)).toEqual(['L6-chamonix-ucpa']);
    expect(resort[0].line).toMatch(/no resort matched.*no conditions data/);
    expect(r.unresolved.filter((u) => u.kind === 'disagreement').map((u) => u.leg_id)).not.toContain('L6-chamonix-ucpa');
    expect(r.caveat_line).toMatch(/1 ski leg has no conditions data/);
  });
});
