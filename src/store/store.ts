/**
 * Trip state on disk. A plain JSON file per trip, behind the interface a
 * key-value store will later use.
 *
 * The store enforces the key lifecycle rather than trusting stages to respect
 * it. A stage that tries to rewrite an itinerary gets an error naming the key,
 * not a silently corrupted plan.
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { classify, isUnder, tripPrefix } from './keys.js';

export interface StateRecord {
  key: string;
  value: unknown;
  written_at: string;
  written_by: string;
}

export class TripStore {
  readonly tripId: string;
  private readonly file: string;
  private records = new Map<string, StateRecord>();
  /**
   * A store opened over state that is not ours to change: the published plans,
   * which a deployment serves to anyone and no run may write to.
   *
   * The read paths never flush, so this guards against a future one that does
   * rather than against anything today. It is here because "nothing writes
   * there" is the isolation guarantee, and a guarantee that holds only while
   * every caller remembers it is not one.
   */
  private readonly readOnly: boolean;

  constructor(tripId: string, stateDir = 'state', readOnly = false) {
    this.tripId = tripId;
    this.readOnly = readOnly;
    this.file = join(stateDir, `${tripId}.json`);
    if (existsSync(this.file)) {
      const parsed = JSON.parse(readFileSync(this.file, 'utf8')) as { records: StateRecord[] };
      for (const r of parsed.records) this.records.set(r.key, r);
    }
  }

  get<T>(key: string): T | undefined {
    return this.records.get(key)?.value as T | undefined;
  }

  has(key: string): boolean {
    return this.records.has(key);
  }

  /**
   * Write one key. Throws on a lifecycle violation; the message names the key
   * and what to do instead, because a stage may see it as a tool result.
   */
  put(key: string, value: unknown, writtenBy: string): void {
    if (this.readOnly) {
      throw new Error(`${this.file} is published state and read-only. ${key} was not written.`);
    }
    const lifecycle = classify(key);
    if (this.records.has(key)) {
      if (lifecycle === 'write-once') {
        throw new Error(
          `${key} is write-once and already exists. An itinerary change is a new trip, not an update.`,
        );
      }
      if (lifecycle === 'append-only') {
        throw new Error(
          `${key} is append-only and already exists. Write a new record under a later as_of instead of overwriting this one.`,
        );
      }
    }
    this.records.set(key, {
      key,
      value,
      written_at: new Date().toISOString(),
      written_by: writtenBy,
    });
  }

  /** Regenerable keys only. Used when a stage re-runs and replaces its own output. */
  invalidate(key: string): void {
    if (this.readOnly) {
      throw new Error(`${this.file} is published state and read-only. ${key} was not dropped.`);
    }
    const lifecycle = classify(key);
    if (lifecycle !== 'regenerable') {
      throw new Error(`${key} is ${lifecycle} and cannot be invalidated.`);
    }
    this.records.delete(key);
  }

  keys(prefix?: string): string[] {
    const all = [...this.records.keys()].sort();
    return prefix ? all.filter((k) => isUnder(k, prefix)) : all;
  }

  list<T>(prefix: string): T[] {
    return this.keys(prefix).map((k) => this.records.get(k)!.value as T);
  }

  /** Every key under this trip, in write order, for the "read the state file" check. */
  all(): StateRecord[] {
    return [...this.records.values()];
  }

  flush(): string {
    if (this.readOnly) {
      throw new Error(`${this.file} is published state and read-only. Nothing was flushed.`);
    }
    mkdirSync(dirname(this.file), { recursive: true });
    const payload = {
      trip_id: this.tripId,
      prefix: tripPrefix(this.tripId),
      flushed_at: new Date().toISOString(),
      records: [...this.records.values()],
    };
    writeFileSync(this.file, JSON.stringify(payload, null, 2) + '\n', 'utf8');
    return this.file;
  }
}
