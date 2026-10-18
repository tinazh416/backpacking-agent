/**
 * Mint and inspect invite codes.
 *
 *   CONTROL_DIR=./control npm run codes -- mint 5 --label friends
 *   CONTROL_DIR=./control npm run codes -- list
 *
 * **The plaintext is printed once and never stored.** Only a SHA-256 of it goes
 * in the control file, so a leaked volume yields no working codes and there is
 * no "show me the codes again" — mint more instead.
 *
 * A code is claimed when a trip is submitted and consumed when its run starts.
 * The two are separate so a queued run killed by a restart leaves the code
 * unburned; `list` shows which is which.
 */

import {
  CONTROL_DIR,
  DEMO_BUDGET_USD,
  RUN_BUDGET_USD,
  correct,
  mintCodes,
  mutate,
  readControl,
  spend,
} from '../src/web/control.js';

function usage(): never {
  console.error(
    [
      'Usage:',
      '  npm run codes -- mint <count> [--label <text>]',
      '  npm run codes -- list',
      '  npm run codes -- settle <tripId> <usd>   record what a run really cost',
      '',
      'CONTROL_DIR must be set. It is the directory the deployment reads.',
    ].join('\n'),
  );
  process.exit(1);
}

function main(): void {
  if (!CONTROL_DIR) {
    console.error('CONTROL_DIR is not set, so there is no control state to read or write.');
    process.exit(1);
  }
  const [command, ...rest] = process.argv.slice(2);

  if (command === 'mint') {
    const count = Number(rest[0]);
    if (!Number.isInteger(count) || count < 1 || count > 100) usage();
    const labelAt = rest.indexOf('--label');
    const label = labelAt === -1 ? undefined : rest[labelAt + 1];

    const codes = mintCodes(count, label);
    console.log(`${codes.length} code(s), shown once. They are stored hashed:\n`);
    for (const code of codes) console.log(`  ${code}`);
    console.log(`\nControl state: ${CONTROL_DIR}`);
    return;
  }

  if (command === 'list') {
    const state = readControl();
    const s = spend(state);
    console.log(`codes: ${state.codes.length}`);
    for (const c of state.codes) {
      const status = c.consumed_at
        ? `used ${c.consumed_at.slice(0, 16)} by ${c.claimed_by ?? '?'}`
        : c.claimed_by
          ? `claimed by ${c.claimed_by}, not yet started`
          : 'unused';
      console.log(`  ${c.hash.slice(0, 12)}…  ${c.label ?? '-'}  ${status}`);
    }
    console.log(
      `\nspend: $${s.settled_usd.toFixed(2)} measured` +
        (s.unmeasured_usd > 0 ? ` + $${s.unmeasured_usd.toFixed(2)} unmeasured` : '') +
        (s.reserved_usd > 0 ? ` + $${s.reserved_usd.toFixed(2)} reserved` : '') +
        ` of $${s.cap_usd.toFixed(2)} — $${s.remaining_usd.toFixed(2)} left, ` +
        `which is ${Math.floor(s.remaining_usd / RUN_BUDGET_USD)} more run(s) at $${RUN_BUDGET_USD.toFixed(2)} each`,
    );
    if (s.unmeasured_usd > 0) {
      console.log(
        '  "unmeasured" is a ceiling, not a cost. A call that was interrupted reported nothing,\n' +
          '  and nothing is not zero. Look the real figure up and record it with `settle`.',
      );
      for (const e of state.ledger.filter((x) => (x.unmeasured_usd ?? 0) > 0)) {
        console.log(
          `    ${e.trip_id}: $${e.actual_usd.toFixed(2)} measured, up to $${(e.unmeasured_usd ?? 0).toFixed(2)} unaccounted`,
        );
      }
    }
    console.log(`queue: ${state.queue.map((q) => `${q.trip_id} (${q.status})`).join(', ') || 'empty'}`);
    if (state.instance) {
      console.log(`instance: pid ${state.instance.pid}, last beat ${state.instance.heartbeat_at}`);
    }
    void DEMO_BUDGET_USD;
    return;
  }

  if (command === 'settle') {
    const tripId = rest[0];
    const usd = Number(rest[1]);
    if (!tripId || !Number.isFinite(usd) || usd < 0) usage();
    mutate((state) => correct(state, tripId, usd));
    const s = spend(readControl());
    console.log(`${tripId}: recorded at $${usd.toFixed(2)}, nothing left unaccounted.`);
    console.log(
      `spend: $${s.settled_usd.toFixed(2)} of $${s.cap_usd.toFixed(2)} — $${s.remaining_usd.toFixed(2)} left`,
    );
    return;
  }

  usage();
}

main();
