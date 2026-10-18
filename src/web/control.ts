/**
 * Who may start a run, what it may cost, and whose turn it is.
 *
 * All three live in one file and move under one write. They could have been
 * three, and the first sketch had them that way -- but consuming a code,
 * reserving budget and taking the run slot are one transition, not three, and
 * three files is three chances to perform half of it. One file means the
 * arithmetic is either all applied or none of it is.
 *
 * ## Atomicity
 *
 * `mutate()` reads, applies and writes with **no `await` anywhere inside**.
 * Node runs one thing at a time, so a synchronous read-modify-write cannot
 * interleave with another request's. An `await` in that window is exactly how
 * two visitors would spend one code, and it would be invisible until it
 * happened.
 *
 * The write goes to a temp file and is renamed, so a crash mid-write leaves the
 * previous state rather than a truncated one.
 *
 * ## One instance
 *
 * Every lock here is a variable in one process. Two replicas would each think
 * they held the run slot and each reserve against a budget the other was also
 * spending. There is no way to make that safe in a JSON file on a local disk,
 * so instead it is asserted: a second instance refuses to start rather than
 * running wrong.
 */

import { randomBytes, createHash, timingSafeEqual } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

/**
 * Where the control file lives. Unset means this is not an invite deployment:
 * no codes, no queue, no cap, and the app behaves as it always has.
 *
 * Set, and every one of those is on. One switch, because a half-gated
 * deployment is worse than either -- it reads as protected and is not.
 */
export const CONTROL_DIR = process.env.CONTROL_DIR;

/** Whether this process gates runs at all. */
export const INVITE_MODE = CONTROL_DIR !== undefined;

/**
 * The whole demo budget, in dollars. Every run ever started counts against it,
 * and past it runs refuse.
 */
export const DEMO_BUDGET_USD = Number(process.env.DEMO_BUDGET_USD ?? '60');

/**
 * What one run may spend, and therefore what is reserved while it runs.
 *
 * It exists because the per-stage ceilings do not add up to a number worth
 * reserving: L1 $4 + L2 $18 + L3 $6 + L5 $4 + L6 $3, and L6 re-runs L3 and L5
 * up to three times, which is about $65 of ceiling -- more than the whole cap.
 * Reserving that would mean no run could ever start.
 *
 * So the run gets an envelope instead, enforced between stages and handed to
 * each stage as a ceiling, and the reservation is exactly the envelope. The
 * cost of the envelope is that a run which reaches it stops early; the cost of
 * not having one is that the cap is advisory.
 */
export const RUN_BUDGET_USD = Number(process.env.RUN_BUDGET_USD ?? '20');

/** How long a run may sit awaiting an answer before it gives up the slot. */
export const PARK_AFTER_MS = Number(process.env.PARK_AFTER_MS ?? String(10 * 60 * 1000));

/** Wall clock from first start to abandonment, whatever the run is doing. */
export const ABANDON_AFTER_MS = Number(process.env.ABANDON_AFTER_MS ?? String(60 * 60 * 1000));

/** Trip size this deployment is willing to pay for. Checked after L1. */
export const MAX_LEGS = Number(process.env.MAX_LEGS ?? '4');
export const MAX_DAYS = Number(process.env.MAX_DAYS ?? '16');

/** An instance is considered alive while its heartbeat is this fresh. */
export const INSTANCE_STALE_MS = 90_000;
const HEARTBEAT_MS = 15_000;

// ---------------------------------------------------------------------------
// Shape
// ---------------------------------------------------------------------------

export interface CodeRecord {
  /** SHA-256 of the code. The code itself is printed once and never stored. */
  hash: string;
  created_at: string;
  label?: string;
  /** Held by a trip from the moment it is submitted, so two queued runs cannot share it. */
  claimed_by?: string;
  claimed_at?: string;
  /** Burned when a run actually starts. A queued run killed by a restart leaves this unset. */
  consumed_at?: string;
}

export type QueueStatus = 'waiting' | 'running' | 'parked';

export interface QueueEntry {
  trip_id: string;
  status: QueueStatus;
  code_hash: string;
  submitted_at: string;
  /** First start. The wall-clock cap runs from here and survives parking. */
  started_at?: string;
  parked_at?: string;
}

export interface LedgerEntry {
  trip_id: string;
  /**
   * The envelope this run was given, so the reservation can shrink as real
   * spend lands instead of being counted twice.
   */
  envelope_usd?: number;
  /** What is still held against the cap for work not yet done. */
  reserved_usd: number;
  /** Money a completed result message accounted for. Only ever goes up. */
  actual_usd: number;
  /**
   * The ceiling on what an interrupted call could have spent without saying so.
   *
   * Cost arrives only on a `result` message, so a call aborted or killed
   * mid-stream reports nothing — not zero, *nothing*. Recording zero is what
   * lets a kill be free, and enough free kills make the cap count nothing.
   * Recording a guess would launder an invention into a measurement. So the
   * known-unknown is kept as what it is: an upper bound, counted against the
   * cap, and shown separately from money we actually observed.
   */
  unmeasured_usd?: number;
  updated_at: string;
}

export interface InstanceRecord {
  id: string;
  pid: number;
  started_at: string;
  heartbeat_at: string;
}

export interface ControlState {
  version: 1;
  instance: InstanceRecord | null;
  codes: CodeRecord[];
  queue: QueueEntry[];
  ledger: LedgerEntry[];
}

function empty(): ControlState {
  return { version: 1, instance: null, codes: [], queue: [], ledger: [] };
}

// ---------------------------------------------------------------------------
// The file
// ---------------------------------------------------------------------------

function file(dir: string): string {
  return join(dir, 'control.json');
}

export function readControl(dir = CONTROL_DIR): ControlState {
  if (dir === undefined) return empty();
  const path = file(dir);
  if (!existsSync(path)) return empty();
  try {
    const parsed = JSON.parse(readFileSync(path, 'utf8')) as Partial<ControlState>;
    return {
      version: 1,
      instance: parsed.instance ?? null,
      codes: parsed.codes ?? [],
      queue: parsed.queue ?? [],
      ledger: parsed.ledger ?? [],
    };
  } catch (err) {
    // Refuse rather than start fresh. An unreadable control file with a budget
    // in it must not become an empty one with the budget unspent.
    throw new Error(
      `${path} could not be read (${err instanceof Error ? err.message : String(err)}). ` +
        'Fix or remove it deliberately; starting with an empty ledger would hand out the whole budget again.',
    );
  }
}

function writeControl(dir: string, state: ControlState): void {
  mkdirSync(dir, { recursive: true });
  const path = file(dir);
  const tmp = `${path}.${process.pid}.tmp`;
  writeFileSync(tmp, JSON.stringify(state, null, 2) + '\n', 'utf8');
  // Rename is atomic on both platforms we care about, so a crash mid-write
  // leaves the previous state rather than half of this one.
  renameSync(tmp, path);
}

/**
 * Apply a change to control state.
 *
 * **Synchronous on purpose, all the way through.** The callback must not be
 * async and must not await: the read, the change and the write have to be one
 * uninterrupted turn of the event loop, or two requests can both read a code as
 * unclaimed. The type says so, and so does this comment, because the type alone
 * would not stop someone making the callback async.
 */
export function mutate<T>(fn: (state: ControlState) => T, dir = CONTROL_DIR): T {
  if (dir === undefined) {
    throw new Error('CONTROL_DIR is not set, so there is no control state to change.');
  }
  const state = readControl(dir);
  const result = fn(state);
  writeControl(dir, state);
  return result;
}

// ---------------------------------------------------------------------------
// One instance
// ---------------------------------------------------------------------------

export class SecondInstance extends Error {
  constructor(other: InstanceRecord) {
    super(
      `Another instance (pid ${other.pid}, started ${other.started_at}) was alive ${other.heartbeat_at}. ` +
        'The run slot, the single-use codes and the spend ledger are all state in one process, so two ' +
        'instances would each believe they held them. Scale this service to one replica. ' +
        'If this is a restart and the old instance is definitely gone, set CONTROL_TAKEOVER=1 once.',
    );
    this.name = 'SecondInstance';
  }
}

let heartbeat: NodeJS.Timeout | undefined;

/**
 * Claim this process as the only instance, or throw.
 *
 * Freshness is the only evidence available -- there is no way to ask another
 * container whether it is alive -- so a heartbeat newer than INSTANCE_STALE_MS
 * is taken as live. A restart that comes back inside that window looks like a
 * second instance, which is why the refusal names the override rather than
 * leaving someone to guess.
 */
export function claimInstance(dir = CONTROL_DIR): InstanceRecord | null {
  if (dir === undefined) return null;
  const takeover = process.env.CONTROL_TAKEOVER === '1';
  const now = Date.now();
  const id = randomBytes(8).toString('hex');

  const claimed = mutate((state) => {
    const other = state.instance;
    if (
      other &&
      other.id !== id &&
      !takeover &&
      now - Date.parse(other.heartbeat_at) < INSTANCE_STALE_MS
    ) {
      throw new SecondInstance(other);
    }
    const record: InstanceRecord = {
      id,
      pid: process.pid,
      started_at: new Date(now).toISOString(),
      heartbeat_at: new Date(now).toISOString(),
    };
    state.instance = record;
    return record;
  }, dir);

  if (heartbeat) clearInterval(heartbeat);
  heartbeat = setInterval(() => {
    try {
      mutate((state) => {
        if (state.instance?.id === claimed.id) {
          state.instance.heartbeat_at = new Date().toISOString();
        }
      }, dir);
    } catch {
      // A heartbeat that cannot be written is not a reason to kill a run in
      // flight. The next boot will see a stale beat, which is the truth.
    }
  }, HEARTBEAT_MS);
  heartbeat.unref?.();
  return claimed;
}

/** For tests and for a clean shutdown. */
export function releaseInstance(dir = CONTROL_DIR): void {
  if (heartbeat) clearInterval(heartbeat);
  heartbeat = undefined;
  if (dir === undefined) return;
  try {
    mutate((state) => {
      state.instance = null;
    }, dir);
  } catch {
    // Shutdown is not a place to throw.
  }
}

// ---------------------------------------------------------------------------
// Codes
// ---------------------------------------------------------------------------

/** Unambiguous in a message: no 0/O, no 1/l. */
const ALPHABET = 'abcdefghjkmnpqrstuvwxyz23456789';

export function newCode(): string {
  const bytes = randomBytes(16);
  const chars = [...bytes].map((b) => ALPHABET[b % ALPHABET.length]).join('');
  return `${chars.slice(0, 5)}-${chars.slice(5, 10)}-${chars.slice(10, 15)}`;
}

export function hashCode(code: string): string {
  return createHash('sha256').update(code.trim().toLowerCase()).digest('hex');
}

/**
 * Compared without short-circuiting on the first differing byte.
 *
 * The codes are random and long enough that a timing attack is not the
 * realistic threat, but a hash comparison is the one place it costs nothing to
 * be right.
 */
function sameHash(a: string, b: string): boolean {
  const left = Buffer.from(a, 'hex');
  const right = Buffer.from(b, 'hex');
  return left.length === right.length && timingSafeEqual(left, right);
}

export function findCode(state: ControlState, code: string): CodeRecord | undefined {
  const hash = hashCode(code);
  return state.codes.find((c) => sameHash(c.hash, hash));
}

/** Mint codes. The plaintext is returned to the caller and never written down. */
export function mintCodes(count: number, label: string | undefined, dir = CONTROL_DIR): string[] {
  const codes = Array.from({ length: count }, newCode);
  mutate((state) => {
    for (const code of codes) {
      state.codes.push({
        hash: hashCode(code),
        created_at: new Date().toISOString(),
        ...(label ? { label } : {}),
      });
    }
  }, dir);
  return codes;
}

// ---------------------------------------------------------------------------
// The ledger
// ---------------------------------------------------------------------------

export interface Spend {
  /** Observed: a result message said so. */
  settled_usd: number;
  /** Not observed and not zero: the ceiling on interrupted calls. */
  unmeasured_usd: number;
  /** Held for work not yet done. */
  reserved_usd: number;
  committed_usd: number;
  cap_usd: number;
  remaining_usd: number;
}

export function spend(state: ControlState, cap = DEMO_BUDGET_USD): Spend {
  const settled = state.ledger.reduce((n, e) => n + e.actual_usd, 0);
  const unmeasured = state.ledger.reduce((n, e) => n + (e.unmeasured_usd ?? 0), 0);
  const reserved = state.ledger.reduce((n, e) => n + e.reserved_usd, 0);
  const committed = settled + unmeasured + reserved;
  return {
    settled_usd: settled,
    unmeasured_usd: unmeasured,
    reserved_usd: reserved,
    committed_usd: committed,
    cap_usd: cap,
    remaining_usd: cap - committed,
  };
}

/** Whether another run's envelope fits in what is left. */
export function canAfford(state: ControlState, envelope = RUN_BUDGET_USD, cap = DEMO_BUDGET_USD): boolean {
  return spend(state, cap).remaining_usd >= envelope;
}

export function entryFor(state: ControlState, tripId: string): LedgerEntry {
  let entry = state.ledger.find((e) => e.trip_id === tripId);
  if (!entry) {
    entry = { trip_id: tripId, reserved_usd: 0, actual_usd: 0, updated_at: new Date().toISOString() };
    state.ledger.push(entry);
  }
  return entry;
}

/** Hold the envelope while the run is active. Call inside a mutate(). */
export function reserve(state: ControlState, tripId: string, envelope = RUN_BUDGET_USD): void {
  const entry = entryFor(state, tripId);
  entry.envelope_usd = envelope;
  entry.reserved_usd = Math.max(0, envelope - entry.actual_usd - (entry.unmeasured_usd ?? 0));
  entry.updated_at = new Date().toISOString();
}

/**
 * Record spend while the run is still going. Call inside a mutate().
 *
 * The reservation shrinks by what has landed, so the total held against the cap
 * stays the envelope rather than growing as real spend arrives. A run killed
 * after this has already been written loses only the call that was in flight.
 */
export function accrue(
  state: ControlState,
  tripId: string,
  measuredUsd: number,
  unmeasuredBoundUsd: number,
): void {
  const entry = entryFor(state, tripId);
  // Monotonic: a later report that saw less has lost information, not spent
  // less, and the ledger must never go down while a run is in flight.
  entry.actual_usd = Math.max(entry.actual_usd, measuredUsd);
  entry.unmeasured_usd = unmeasuredBoundUsd;
  const envelope = entry.envelope_usd ?? RUN_BUDGET_USD;
  entry.reserved_usd = Math.max(0, envelope - entry.actual_usd - entry.unmeasured_usd);
  entry.updated_at = new Date().toISOString();
}

/**
 * Give the envelope back and record what was actually spent. Call inside a
 * mutate().
 *
 * Parking settles too, with the partial cost: a run that reached L3 before
 * nobody answered has spent that money whether or not it ever finishes, and a
 * released reservation that forgot it would hand the same dollars out twice.
 */
export function settle(
  state: ControlState,
  tripId: string,
  costUsd: number,
  /**
   * What an interrupted call may have spent without reporting it. Zero when the
   * run ended cleanly, because then every call reported.
   */
  unmeasuredUsd = 0,
): void {
  const entry = entryFor(state, tripId);
  entry.reserved_usd = 0;
  entry.actual_usd = Math.max(entry.actual_usd, costUsd);
  entry.unmeasured_usd = unmeasuredUsd;
  entry.updated_at = new Date().toISOString();
}

/**
 * Replace a run's recorded cost with one somebody looked up.
 *
 * The only way to clear an unmeasured bound: an aborted call's real cost is not
 * recoverable from here, but it is on the Anthropic console, and a bound that
 * is known to be wrong should not go on holding budget.
 */
export function correct(state: ControlState, tripId: string, actualUsd: number): void {
  const entry = entryFor(state, tripId);
  entry.actual_usd = actualUsd;
  entry.unmeasured_usd = 0;
  entry.reserved_usd = 0;
  entry.updated_at = new Date().toISOString();
}

// ---------------------------------------------------------------------------
// The queue
// ---------------------------------------------------------------------------

export function active(state: ControlState): QueueEntry | undefined {
  return state.queue.find((q) => q.status === 'running');
}

export function waiting(state: ControlState): QueueEntry[] {
  return state.queue.filter((q) => q.status === 'waiting');
}

/** 1-based, or null when this trip is not waiting. */
export function positionOf(state: ControlState, tripId: string): number | null {
  const index = waiting(state).findIndex((q) => q.trip_id === tripId);
  return index === -1 ? null : index + 1;
}

export function queueEntry(state: ControlState, tripId: string): QueueEntry | undefined {
  return state.queue.find((q) => q.trip_id === tripId);
}
