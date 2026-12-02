/**
 * Snow exposure: the rules the step was built on.
 *
 * - An estimate from snow cover carries low confidence; base depth carries more.
 * - Missing data produces no finding, never a guess.
 * - Writing findings never overwrites research, and a second write is refused.
 * - Nothing introduces a vocabulary value: sources, topics, slots and coverage
 *   states are all ones the code already has.
 * - get_snow_exposure, the findings on file and the 3D scene agree.
 */

import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { computeLegSnow, SNOW_CONFIDENCE, type LegSnowInput } from '../src/data/snow/exposure.js';
import { snowFindings, snowQuestion, SNOW_TOPIC, SNOW_WRITER } from '../src/data/snow/findings.js';
import { buildScene } from '../src/data/snow/scene.js';
import { computeCoverage, summarizeCoverage } from '../src/data/coverage.js';
import { researchBatchSchema } from '../src/schemas.js';
import { EQUIPMENT_SLOTS, RESEARCH_SOURCES, SLOT_DEFS } from '../src/types.js';
import { effectsForTopic, FINDING_EFFECTS } from '../src/l6/invalidate.js';
import { TripStore } from '../src/store/store.js';
import { writeResearch } from '../src/tools/handlers.js';
import { getSnowExposure } from '../src/mcp/tools-data.js';
import { legResearch, openTrip } from '../src/data/trips.js';
import { REPO_ROOT, type McpContext } from '../src/mcp/context.js';
import { WAREHOUSE_FILE } from '../src/data/warehouse.js';

const HASHES = { resorts_csv: 'a'.repeat(64), snow_csv: 'b'.repeat(64), snowfall_csv: null };

function input(over: Partial<LegSnowInput> = {}): LegSnowInput {
  return {
    leg_id: 'L2', location: 'UCPA Val Thorens, France (2300m)',
    days: [
      { day_id: 'd07', date: '2026-11-28', ski_day: false },
      { day_id: 'd08', date: '2026-11-29', ski_day: true },
      { day_id: 'd10', date: '2026-12-01', ski_day: true },
    ],
    resort: { resort_id: 74, resort_name: 'Val Thorens', lowest_point_m: 1110, highest_point_m: 3230, grid_cell_id: '45.375,6.625', location_suspect: false },
    cover: [
      { month: 11, snow_cover_pct: 50, cover_basis: 'reported' },
      { month: 12, snow_cover_pct: 0, cover_basis: 'absent_treated_as_zero' },
    ],
    base_by_month: [],
    cells: [],
    ...over,
  };
}

describe('snow line', () => {
  it('estimates from snow cover at low confidence, and says it is an estimate', () => {
    const e = computeLegSnow(input());
    expect(e.months).toHaveLength(1);
    expect(e.months[0]).toMatchObject({ month: 11, method: 'cover_estimate', bound: 'estimate', snow_line_m: 2170, village_vs_line: 'above' });
    expect(e.months[0].confidence).toBeLessThan(0.5);
    const f = snowFindings(e, HASHES, '2026-12-02', [])!.findings[0];
    expect(f.confidence).toBe(SNOW_CONFIDENCE.cover_estimate);
    expect(f.finding).toMatch(/LOW CONFIDENCE estimate/);
  });

  it('prefers reported base depth, and then only claims at or below the lowest point', () => {
    const e = computeLegSnow(input({ base_by_month: [{ month: 11, base_depth_median_cm: 60, reported_days: 40 }] }));
    expect(e.months[0]).toMatchObject({ method: 'base_depth', bound: 'at_or_below', snow_line_m: 1110, confidence: SNOW_CONFIDENCE.base_depth });
  });

  it('gives no finding for a month missing from snow.csv, even though gold counts it as 0%', () => {
    const e = computeLegSnow(input());
    expect(e.months.map((m) => m.month)).toEqual([11]);
    expect(e.no_result.join(' ')).toMatch(/Dec: no reported base depth and no snow-cover row/);
    expect(e.days.find((d) => d.day_id === 'd10')!.on_snow).toBe('unknown');
  });

  it('gives no finding at all without a resort, or with a suspect location', () => {
    for (const over of [{ resort: null }, { resort: { ...input().resort!, location_suspect: true } }]) {
      const e = computeLegSnow(input(over));
      expect(e.months).toEqual([]);
      expect(snowFindings(e, HASHES, '2026-12-02', [])).toBeNull();
      expect(snowQuestion(e)).toBeNull();
    }
  });

  it('infers nothing about the village when the leg states no elevation', () => {
    const e = computeLegSnow(input({ location: 'UCPA Val Thorens, France' }));
    expect(e.months[0].village_vs_line).toBe('unknown');
    expect(snowQuestion(e)).toBeNull();
    expect(e.days.find((d) => d.day_id === 'd07')!.on_snow).toBe('unknown');
  });
});

describe('no new vocabulary', () => {
  const e = computeLegSnow(input());
  const batch = snowFindings(e, HASHES, '2026-12-02', ['TRIP#t#LEG#L2#RESEARCH#conditions:temperature#2026-09-16'])!;

  it('writes findings the research schema accepts, with a source from RESEARCH_SOURCES', () => {
    expect(researchBatchSchema.safeParse(batch).success).toBe(true);
    for (const f of batch.findings) expect(RESEARCH_SOURCES).toContain(f.source);
    expect(batch.findings[0].conflicts_with).toEqual(['TRIP#t#LEG#L2#RESEARCH#conditions:temperature#2026-09-16']);
  });

  it('uses a topic the replan table already classifies, reaching only demand', () => {
    expect(effectsForTopic(SNOW_TOPIC)).toEqual(['demand']);
    expect(effectsForTopic(SNOW_TOPIC)).not.toEqual([...FINDING_EFFECTS]);
  });

  it('raises a question instead of a slot, naming only slots that exist', () => {
    const q = snowQuestion(e)!;
    const named = [...q.why_unclassified.matchAll(/\b([a-z]+(?:_[a-z]+)+)\b/g)].map((m) => m[1]);
    expect(named).toContain('walking_shoes_cold_wet');
    for (const s of named) expect(EQUIPMENT_SLOTS as readonly string[]).toContain(s);
    // The premise of the question: no slot is about grip underfoot on snow or ice.
    expect(EQUIPMENT_SLOTS.filter((s) => /\b(traction|grip|spikes?|icy)\b/i.test(`${s.replace(/_/g, ' ')} ${SLOT_DEFS[s].label}`))).toEqual([]);
  });
});

describe('research is never overwritten', () => {
  it('appends a new record, refuses a second, and leaves every earlier record byte-identical', () => {
    const dir = mkdtempSync(join(tmpdir(), 'snow-'));
    try {
      cpSync(join(REPO_ROOT, 'state/trip-learn-french-and-ski.json'), join(dir, 'trip-learn-french-and-ski.json'));
      const store = new TripStore('trip-learn-french-and-ski', dir);
      const research = () => store.all().filter((r) => r.key.includes('#RESEARCH#')).map((r) => JSON.stringify(r));
      const before = research();

      const batch = { ...snowFindings(computeLegSnow(input({ leg_id: 'L2-val-thorens-ucpa' })), HASHES, '2026-12-01', [])! };
      batch.findings = batch.findings.map((f) => ({ ...f, leg_id: 'L2-val-thorens-ucpa', as_of: '2026-12-01' }));
      const first = writeResearch(store, 'trip-learn-french-and-ski', batch, SNOW_WRITER);
      expect(first.ok).toBe(true);
      const second = writeResearch(store, 'trip-learn-french-and-ski', batch, SNOW_WRITER);
      expect(second.ok).toBe(false);
      expect(second.ok ? '' : second.error).toMatch(/append-only/);

      const after = research();
      expect(after.filter((r) => before.includes(r))).toEqual(before);
      expect(after.length).toBe(before.length + 1);
      const written = store.all().find((r) => r.key.endsWith('#RESEARCH#conditions:snow#2026-12-01'))!;
      expect(written.written_by).toBe(SNOW_WRITER);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

const ctx: McpContext = { stateDir: join(REPO_ROOT, 'state'), warehouseFile: WAREHOUSE_FILE, sqlDir: join(REPO_ROOT, 'sql') };

describe.skipIf(!existsSync(WAREHOUSE_FILE))('against the real warehouse and the French trip', () => {
  it('get_snow_exposure agrees with the findings on file', async () => {
    const trip = openTrip('trip-learn-french-and-ski');
    for (const legId of ['L2-val-thorens-ucpa', 'L3-tignes-ucpa']) {
      const tool = await getSnowExposure(ctx, { tripId: 'trip-learn-french-and-ski', legId });
      const onFile = legResearch(trip, legId, SNOW_TOPIC).filter((r) => r.written_by === SNOW_WRITER);
      if (onFile.length === 0) continue; // not written on this checkout
      const findings = onFile[0].findings;
      expect(findings.map((f) => f.confidence)).toEqual(tool.snow_line.map((m) => m.confidence));
      for (const [i, m] of tool.snow_line.entries()) expect(findings[i].finding).toContain(`${m.snow_line_m} m`);
    }
  });

  it('gives Chamonix no snow line, because no resort matched', async () => {
    const tool = await getSnowExposure(ctx, { tripId: 'trip-learn-french-and-ski', legId: 'L6-chamonix-ucpa' });
    expect(tool.snow_line).toEqual([]);
    expect(tool.no_finding_because.join(' ')).toMatch(/no resort matched/);
  });

  it('builds the 3D scene from get_snow_exposure and nothing else', async () => {
    const scene = await buildScene(ctx, 'trip-learn-french-and-ski');
    expect(Object.keys(scene).sort()).toEqual(['generated_at', 'headline', 'legs', 'ski_day_coverage', 'source', 'terrain', 'terrain_attribution', 'trip_id']);
    // The headline is the coverage page's summary, narrowed to the ski days: same slots, same order.
    const cov = computeCoverage(openTrip('trip-learn-french-and-ski', ctx.stateDir));
    const page = summarizeCoverage(cov).filter((m) => m.kind === 'gap').map((m) => m.slot);
    const gaps = scene.headline.items.filter((m) => m.kind === 'gap');
    expect(page).toEqual(expect.arrayContaining(gaps.map((m) => m.slot)));
    expect(scene.headline.ski_days).toBe(17);
    expect(gaps.find((m) => m.slot === 'snow_eye_protection')).toMatchObject({ display: 'ski goggles', days: 17 });
    expect(scene.headline.text).toMatch(/^Missing on all 17 ski days: .*ski goggles/);
    for (const leg of scene.legs) {
      const strip = scene.ski_day_coverage[leg.leg_id];
      expect(strip.ski_days).toBe(leg.days.filter((d) => d.ski_day).length);
      expect(strip.counts.gap + strip.counts.covered + strip.counts.provided_on_site).toBe(strip.needs.length);
    }
    for (const t of Object.values(scene.terrain)) expect(['ok', 'unavailable']).toContain(t.status);
    for (const leg of scene.legs) {
      expect(leg).toEqual(await getSnowExposure(ctx, { tripId: 'trip-learn-french-and-ski', legId: leg.leg_id }));
      for (const d of leg.days) expect(['gap', 'provided_on_site', 'covered', 'no_needs']).toContain(d.coverage);
    }
    const py = readFileSync(join(REPO_ROOT, 'scripts/blender/build_scene.py'), 'utf8');
    expect(py).not.toMatch(/random|noise|displace/i);
  });
});
