/**
 * The run record: where it lives in the lifecycle, and what the table flags.
 *
 * Telemetry is the one key type that is worth nothing to the plan and
 * everything to the question "why does the plan look like this". So the rules
 * that matter are the ones that keep it: it is append-only so two runs can be
 * compared rather than the later one replacing the earlier, and L6 must refuse
 * to drop it even though no stage regenerates it.
 */

import { afterEach, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { classify, telemetryKey, telemetryPrefix } from '../src/store/keys.js';
import { TripStore } from '../src/store/store.js';
import { planInvalidation } from '../src/l6/invalidate.js';
import { findAnomalies, RunRecorder } from '../src/telemetry.js';
import { profileKey } from '../src/store/keys.js';
import type { RunTelemetry, StageTelemetry } from '../src/types.js';

const T = 'trip';
const AT = '2026-10-17T09:15:00.000Z';

function stage(over: Partial<StageTelemetry> = {}): StageTelemetry {
  return {
    stage: 'L3',
    started_at: AT,
    duration_ms: 1000,
    api_duration_ms: 1,
    cost_usd: 1.5,
    tool_calls: 4,
    turns: 6,
    max_turns: 30,
    stubbed: false,
    model: true,
    ...over,
  };
}

function run(over: Partial<RunTelemetry> = {}): RunTelemetry {
  return {
    run_id: AT,
    trip_id: T,
    entrypoint: 'resume',
    started_at: AT,
    finished_at: AT,
    duration_ms: 2000,
    cost_usd: 1.5,
    fixture: null,
    git_commit: 'abc1234',
    leg_count: 6,
    stages: [stage()],
    ...over,
  };
}

describe('telemetryKey', () => {
  it('nests under the trip and carries the start instant', () => {
    expect(telemetryKey(T, AT)).toBe(`TRIP#${T}#TELEMETRY#${AT}`);
  });

  it('is prefixed so every run of a trip reads back together', () => {
    const key = telemetryKey(T, AT);
    expect(key.startsWith(telemetryPrefix(T))).toBe(true);
  });

  it('refuses a timestamp containing the separator', () => {
    // The whole state file is keyed on #; a segment carrying one makes the key
    // ambiguous and the record unfindable.
    expect(() => telemetryKey(T, '2026#10#17')).toThrow(/contains/);
  });

  it('refuses an empty timestamp', () => {
    expect(() => telemetryKey(T, '')).toThrow(/empty/);
  });
});

describe('classify', () => {
  it('treats a run record as append-only', () => {
    // Not regenerable: no stage produces it. Not run-status either -- RUN is
    // overwritten freely, and the point of this one is that it accumulates.
    expect(classify(telemetryKey(T, AT))).toBe('append-only');
  });

  it('keeps RUN and TELEMETRY apart', () => {
    expect(classify(`TRIP#${T}#RUN`)).toBe('run-status');
    expect(classify(telemetryKey(T, AT))).toBe('append-only');
  });

  it('does not classify a bare TELEMETRY segment with no timestamp', () => {
    expect(() => classify(`TRIP#${T}#TELEMETRY`)).toThrow(/unclassified/);
  });
});

describe('the store', () => {
  function seeded(): TripStore {
    return new TripStore(T, 'state-test-never-written');
  }

  it('refuses to overwrite a recorded run', () => {
    // Append-only is what makes two runs comparable. An overwrite would leave
    // only the most recent, which is the state this work existed to fix.
    const store = seeded();
    store.put(telemetryKey(T, AT), run(), 'run');
    expect(() => store.put(telemetryKey(T, AT), run(), 'run')).toThrow(/append-only/);
  });

  it('keeps runs side by side under one prefix', () => {
    const store = seeded();
    const later = '2026-10-17T11:00:00.000Z';
    store.put(telemetryKey(T, AT), run(), 'run');
    store.put(telemetryKey(T, later), run({ run_id: later, started_at: later }), 'run');
    expect(store.list<RunTelemetry>(telemetryPrefix(T))).toHaveLength(2);
  });

  it('refuses to invalidate one', () => {
    const store = seeded();
    store.put(telemetryKey(T, AT), run(), 'run');
    expect(() => store.invalidate(telemetryKey(T, AT))).toThrow(/append-only/);
  });
});

describe('planInvalidation', () => {
  it('REFUSES TO DROP THE RUN HISTORY', () => {
    // The requirement. A re-plan that erased what ran would destroy the only
    // evidence of why the plan looks the way it does, and it buys nothing:
    // no stage reads it.
    const store = new TripStore(T, 'state-test-never-written');
    store.put(telemetryKey(T, AT), run(), 'run');
    const plan = planInvalidation(store, ['L3'], [telemetryKey(T, AT)], []);
    expect(plan.toDrop).not.toContain(telemetryKey(T, AT));
    expect(plan.refused.map((r) => r.key)).toContain(telemetryKey(T, AT));
  });

  it('says why, in terms that are about the record and not about research', () => {
    const store = new TripStore(T, 'state-test-never-written');
    store.put(telemetryKey(T, AT), run(), 'run');
    const plan = planInvalidation(store, [], [telemetryKey(T, AT)], []);
    const reason = plan.refused.find((r) => r.key === telemetryKey(T, AT))!.reason;
    expect(reason).toMatch(/run history/);
    expect(reason).not.toMatch(/as_of/);
  });

  it('still drops the regenerable keys around it', () => {
    // Refusing the record must not make the sweep conservative about anything
    // else: L3 re-running still means the profile goes.
    const store = new TripStore(T, 'state-test-never-written');
    store.put(profileKey(T), [{ day_id: 'd1' }], 'L3');
    store.put(telemetryKey(T, AT), run(), 'run');
    const plan = planInvalidation(store, ['L3'], [profileKey(T), telemetryKey(T, AT)], []);
    expect(plan.toDrop).toContain(profileKey(T));
    expect(plan.toDrop).not.toContain(telemetryKey(T, AT));
  });
});

describe('RunRecorder', () => {
  // These flush: the failure path persists the record itself, because the
  // throw is about to skip the flush the caller would have done. So they get a
  // directory of their own rather than the never-written name the rest share.
  const dirs: string[] = [];
  afterEach(() => {
    for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
  });
  function scratchStore(): TripStore {
    const dir = mkdtempSync(join(tmpdir(), 'packing-telemetry-'));
    dirs.push(dir);
    return new TripStore(T, dir);
  }
  function recorder(store: TripStore) {
    return new RunRecorder({ tripId: T, entrypoint: 'test', store });
  }

  it('RECORDS A RUN THAT DIED MID-STAGE', () => {
    // The case the record is most wanted for. Both entrypoints let a thrown
    // stage escape to a top-level catch, which never reaches finish() -- so a
    // crashed run used to leave nothing at all behind.
    const store = scratchStore();
    const rec = recorder(store);
    return rec
      .around('L3', async () => {
        throw new Error('L3 ended with subtype "error_max_turns"');
      })
      .then(
        () => expect.unreachable('around must rethrow'),
        () => {
          const runs = store.list<RunTelemetry>(telemetryPrefix(T));
          expect(runs).toHaveLength(1);
          expect(runs[0].stages[0].stage).toBe('L3');
          expect(runs[0].stages[0].failed).toMatch(/error_max_turns/);
        },
      );
  });

  it('writes once, so the success path does not collide with the failure path', async () => {
    // finish() is called from both. The key is append-only, so a second write
    // would throw and turn a recorded run into a crash of its own.
    const store = scratchStore();
    const rec = recorder(store);
    await rec.around('L4', async () => undefined);
    const first = rec.finish(6);
    const second = rec.finish(6);
    expect(second).toBe(first);
    expect(store.list<RunTelemetry>(telemetryPrefix(T))).toHaveLength(1);
  });

  it('sums a fan-out stage from its calls rather than being told twice', async () => {
    const store = scratchStore();
    const rec = recorder(store);
    await rec.around('L2', async () => undefined, () => ({
      calls: [
        { leg_id: 'a', branch: 'L2.0', duration_ms: 1, api_duration_ms: 1, web_calls: 4, cost_usd: 1.5, turns: 7, max_turns: 24,
          findings: 10, batches: 3, batches_rejected: 1, attempts: 1 },
        { leg_id: 'a', branch: 'L2.1', duration_ms: 1, api_duration_ms: 1, web_calls: 4, cost_usd: 2.5, turns: 9, max_turns: 24,
          findings: 8, batches: 2, batches_rejected: 0, attempts: 1 },
      ],
    }));
    const record = rec.finish(1);
    const l2 = record.stages[0];
    expect(l2.cost_usd).toBe(4);
    expect(l2.turns).toBe(16);
    // Batches sent, accepted or not -- not the number of calls, which the row
    // note already states.
    expect(l2.tool_calls).toBe(6);
    expect(l2.max_turns).toBeNull();
  });
});

describe('a stage that ran no model', () => {
  it('is not flagged for costing nothing', () => {
    // Two stages report a correct zero: L4 is deterministic, and L6 returns
    // early whenever nothing the traveller said invalidated anything -- the
    // commonest outcome. Flagging either would put two entries on every clean
    // run and teach the reader to ignore the list.
    const quiet = stage({ cost_usd: 0, tool_calls: 0, turns: 0, max_turns: null, model: false });
    expect(findAnomalies([run({ stages: [{ ...quiet, stage: 'L4' }] })])).toHaveLength(0);
    expect(findAnomalies([run({ stages: [{ ...quiet, stage: 'L6' }] })])).toHaveLength(0);
  });
});

describe('a fan-out stage', () => {
  it('is not measured against a per-call turn cap', () => {
    // Twelve calls of up to 24 turns is not one call of up to 288. Summing the
    // turns and comparing them to the per-call cap printed "120/24" and
    // flagged a healthy run as having hit a limit.
    const found = findAnomalies([
      run({
        stages: [
          stage({
            stage: 'L2',
            turns: 120,
            max_turns: null,
            calls: [
              {
                leg_id: 'cham',
                branch: 'L2.0',
                duration_ms: 70_000,
                api_duration_ms: 1,
                web_calls: 4,
                cost_usd: 1.1,
                turns: 9,
                max_turns: 24,
                findings: 14,
                batches: 3,
                batches_rejected: 0,
                attempts: 1,
              },
            ],
          }),
        ],
      }),
    ]);
    expect(found).toHaveLength(0);
  });
});

describe('findAnomalies', () => {
  it('flags a model stage that cost nothing', () => {
    const found = findAnomalies([run({ stages: [stage({ cost_usd: 0 })] })]);
    expect(found.map((a) => a.message).join(' ')).toMatch(/cost \$0\.00/);
  });

  it('does not flag L4 for costing nothing', () => {
    const found = findAnomalies([
      run({ stages: [stage({ stage: 'L4', cost_usd: 0, tool_calls: 0, model: false, max_turns: null })] }),
    ]);
    expect(found).toHaveLength(0);
  });

  it('flags a stage that spent money without calling a tool', () => {
    const found = findAnomalies([run({ stages: [stage({ tool_calls: 0 })] })]);
    expect(found.map((a) => a.message).join(' ')).toMatch(/no tool calls/);
  });

  it('flags a stage that stopped at its turn cap', () => {
    // 30 of 30 did not finish, it ran out. The pair is what makes that legible.
    const found = findAnomalies([run({ stages: [stage({ turns: 30, max_turns: 30 })] })]);
    expect(found.map((a) => a.message).join(' ')).toMatch(/turn cap \(30\/30\)/);
  });

  it('flags an L2 call that recorded nothing', () => {
    const found = findAnomalies([
      run({
        stages: [
          stage({
            stage: 'L2',
            calls: [
              {
                leg_id: 'cham',
                branch: 'L2.1',
                duration_ms: 90_000,
                api_duration_ms: 1,
                web_calls: 4,
                cost_usd: 1.8,
                turns: 9,
                max_turns: 24,
                findings: 0,
                batches: 0,
                batches_rejected: 3,
                attempts: 1,
              },
            ],
          }),
        ],
      }),
    ]);
    expect(found.map((a) => a.message).join(' ')).toMatch(/recorded nothing/);
    expect(found[0].where).toBe('L2 L2.1 cham');
  });

  it('flags a leg count that moved between runs', () => {
    // Legs are write-once. A change means a different trip wearing the same id,
    // and every comparison across the two is meaningless.
    const first = run({ run_id: AT, started_at: AT, leg_count: 6 });
    const later = '2026-10-17T11:00:00.000Z';
    const second = run({ run_id: later, started_at: later, leg_count: 5 });
    const found = findAnomalies([second, first]);
    expect(found.map((a) => a.message).join(' ')).toMatch(/6 legs last run, 5 now/);
  });

  it('says nothing about a healthy run', () => {
    const found = findAnomalies([run()]);
    expect(found).toHaveLength(0);
  });
});
