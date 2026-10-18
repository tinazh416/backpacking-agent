/**
 * The liveness guard, and the one case it must not fire on.
 *
 * A run died mid-L2 and exited 0 with nothing recorded: a `query()` whose
 * subprocess went away without the SDK settling its async iterator. A pending
 * promise holds no handle, so the event loop drained and Node exited cleanly
 * while the pipeline was still notionally running.
 *
 * The guard measures silence rather than elapsed time, because L1 and L5 block
 * inside their `ask_user` handler waiting for a person to type. A wall-clock
 * deadline there aborts the traveller for thinking. These tests are mostly
 * about that distinction.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  IDLE_TIMEOUT_MS,
  L3_IDLE_TIMEOUT_MS,
  StageWedged,
  watchdog,
} from '../src/stages/watchdog.js';

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe('watchdog', () => {
  it('aborts after the idle window, with a reason that names the stage', () => {
    const dog = watchdog('L2.1 cham', 1000);
    expect(dog.controller.signal.aborted).toBe(false);
    vi.advanceTimersByTime(1001);
    expect(dog.controller.signal.aborted).toBe(true);
    expect(dog.wedged).toBeInstanceOf(StageWedged);
    expect(dog.wedged?.message).toContain('L2.1 cham');
    // The message has to say why an abort happened, because it surfaces as a
    // failed call in the pool and "aborted" alone explains nothing.
    expect(dog.wedged?.message).toMatch(/wedged/);
  });

  it('does not fire while messages keep arriving', () => {
    const dog = watchdog('L3', 1000);
    for (let i = 0; i < 10; i++) {
      vi.advanceTimersByTime(900);
      dog.tick();
    }
    vi.advanceTimersByTime(900);
    expect(dog.controller.signal.aborted).toBe(false);
  });

  it('DOES NOT FIRE WHILE A PERSON IS ANSWERING', () => {
    // The case that makes this idle-based rather than a deadline. L1 and L5
    // await a human inside the tool handler; silence there is expected.
    const dog = watchdog('L5', 1000);
    const resume = dog.pause();
    vi.advanceTimersByTime(60_000);
    expect(dog.controller.signal.aborted).toBe(false);
    resume();
    // And the window starts again from the answer, not from before the wait.
    vi.advanceTimersByTime(900);
    expect(dog.controller.signal.aborted).toBe(false);
    vi.advanceTimersByTime(200);
    expect(dog.controller.signal.aborted).toBe(true);
  });

  it('survives nested pauses', () => {
    const dog = watchdog('L1', 1000);
    const a = dog.pause();
    const b = dog.pause();
    a();
    vi.advanceTimersByTime(5000);
    // Still paused: one resume of two must not re-arm.
    expect(dog.controller.signal.aborted).toBe(false);
    b();
    vi.advanceTimersByTime(1001);
    expect(dog.controller.signal.aborted).toBe(true);
  });

  it('ignores a resume called twice', () => {
    const dog = watchdog('L1', 1000);
    const resume = dog.pause();
    resume();
    resume();
    vi.advanceTimersByTime(1001);
    expect(dog.controller.signal.aborted).toBe(true);
  });

  it('stops for good, so a finished stage cannot be aborted later', () => {
    const dog = watchdog('L3', 1000);
    dog.stop();
    vi.advanceTimersByTime(60_000);
    expect(dog.controller.signal.aborted).toBe(false);
    expect(dog.wedged).toBeUndefined();
  });

  it('defaults to a window well clear of the slowest turn ever measured', () => {
    // 72.3s/turn was L3's single whole-trip call. The default has to be far
    // enough above that it cannot fire on a call that is merely slow, because
    // what it catches never produces another message at all.
    expect(IDLE_TIMEOUT_MS).toBeGreaterThan(72_300 * 3);
  });
});

describe('maxGapMs', () => {
  it('records the longest silence, not the last one', () => {
    const dog = watchdog('L3', 10_000);
    vi.advanceTimersByTime(3000);
    dog.tick();
    vi.advanceTimersByTime(7000);
    dog.tick();
    vi.advanceTimersByTime(1000);
    dog.tick();
    expect(dog.maxGapMs).toBe(7000);
  });

  it('does not count time a person spent answering', () => {
    // Otherwise the measured maximum becomes a measure of how slowly someone
    // types, and the threshold gets tuned against the wrong thing.
    const dog = watchdog('L5', 100_000);
    const resume = dog.pause();
    vi.advanceTimersByTime(60_000);
    resume();
    vi.advanceTimersByTime(2000);
    dog.tick();
    expect(dog.maxGapMs).toBe(2000);
  });
});

describe('the threshold', () => {
  it('gives L3 more room than the rest, because of the one big write', () => {
    // L3 ends by generating the whole profile in a single tool call -- 714-912
    // entries on the France fixture. 300s fired inside that generation on the
    // first run that used it, aborting a healthy stage at 416s. The others
    // stream a message per turn and have no equivalent single long silence.
    expect(L3_IDLE_TIMEOUT_MS).toBeGreaterThan(IDLE_TIMEOUT_MS);
    // 469s is the measured maximum, from a completed 598s L3. Anything at or
    // below it aborts a healthy stage, which is what 300s did.
    expect(L3_IDLE_TIMEOUT_MS).toBeGreaterThan(469_000);
  });
});
