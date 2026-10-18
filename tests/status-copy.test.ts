/**
 * What the page tells someone about a run.
 *
 * These exist because a parked run was once described as "The server stopped
 * while this run was in progress" — false, confident, and it cost two people
 * twenty minutes of looking for a crash that never happened. The classification
 * bug behind it is fixed, but the reason the lie went unnoticed is that nothing
 * ever read the status copy as a set.
 *
 * So this is read as a set. Two properties, and the second is the one that
 * matters: every state says something, and no two states say the same thing.
 */

import { describe, expect, it } from 'vitest';
import { STATUS_LABEL, acceptsAnswer, statusMessage } from '../app/status.js';
import type { TripView } from '../src/web/jobs.js';

const ALL: TripView['status'][] = [
  'queued',
  'running',
  'awaiting_answer',
  'parked',
  'abandoned',
  'done',
  'failed',
  'interrupted',
  'none',
];

function view(status: TripView['status'], over: Partial<TripView> = {}): TripView {
  return {
    trip_id: 'a-trip-deadbeef',
    name: 'A trip',
    status,
    invite_mode: true,
    queue_position: null,
    run: null,
    written: [],
    legs: [],
    questions: [],
    plan: null,
    ...over,
  };
}

describe('every state is labelled, and no two alike', () => {
  it('labels every status', () => {
    for (const status of ALL) {
      expect(STATUS_LABEL[status], status).toBeTruthy();
    }
  });

  it('gives no two states the same label', () => {
    const labels = ALL.map((s) => STATUS_LABEL[s]);
    expect(new Set(labels).size).toBe(labels.length);
  });

  it('does not call a parked or abandoned run failed', () => {
    // The distinction the whole fix is about: paused and waiting for you, out
    // of time, and broken are three different things to be told.
    expect(STATUS_LABEL.parked).not.toContain('fail');
    expect(STATUS_LABEL.abandoned).not.toContain('fail');
    expect(STATUS_LABEL.parked).not.toBe(STATUS_LABEL.abandoned);
  });
});

describe('every state in progress explains itself, and differently', () => {
  const explained: TripView['status'][] = [
    'queued',
    'running',
    'awaiting_answer',
    'parked',
    'abandoned',
    'failed',
    'interrupted',
  ];

  it('says something for each', () => {
    for (const status of explained) {
      expect(statusMessage(view(status))?.text, status).toBeTruthy();
    }
  });

  it('says nothing for a finished trip, which is its own message', () => {
    expect(statusMessage(view('done'))).toBeNull();
    expect(statusMessage(view('none'))).toBeNull();
  });

  it('gives no two states the same sentence', () => {
    const texts = explained.map((s) => statusMessage(view(s))!.text);
    expect(new Set(texts).size).toBe(texts.length);
  });

  it('never claims the server stopped unless that is what this state means', () => {
    // The exact lie. `interrupted` means only that trip state says a run is in
    // progress and nothing is behind it -- a stopped server is one cause, not
    // the only one, and asserting it was is what made the old line false.
    for (const status of explained) {
      const text = statusMessage(view(status))!.text.toLowerCase();
      if (status === 'parked') {
        expect(text, 'a park is not a crash').not.toContain('server stopped');
      }
      if (status === 'abandoned' || status === 'failed') {
        expect(text, `${status} is not a crash`).not.toContain('server stopped');
      }
    }
  });

  it('tells a parked run it can be answered, and an abandoned one that it cannot', () => {
    expect(statusMessage(view('parked'))!.text.toLowerCase()).toContain('answer');
    expect(statusMessage(view('abandoned'))!.text.toLowerCase()).not.toContain('answer');
    expect(acceptsAnswer(view('parked'))).toBe(true);
    expect(acceptsAnswer(view('abandoned'))).toBe(false);
    expect(acceptsAnswer(view('awaiting_answer'))).toBe(true);
    expect(acceptsAnswer(view('failed'))).toBe(false);
  });

  it('prefers the reason the run recorded over the generic line', () => {
    const note = 'Nobody answered for 11 minutes, so the run gave up its turn.';
    const message = statusMessage(
      view('parked', { run: { note } as unknown as TripView['run'] }),
    );
    expect(message?.text).toBe(note);
    // Still the tone of a recoverable state, not an error.
    expect(message?.tone).toBe('notice');
  });

  it('marks what the reader should worry about, and what it should not', () => {
    for (const status of ['queued', 'running', 'awaiting_answer', 'parked'] as const) {
      expect(statusMessage(view(status))!.tone, status).toBe('notice');
    }
    for (const status of ['abandoned', 'failed', 'interrupted'] as const) {
      expect(statusMessage(view(status))!.tone, status).toBe('error');
    }
  });
});

describe('operator advice does not reach visitors', () => {
  it('offers npm run resume on a single-user install', () => {
    const message = statusMessage(
      view('interrupted', { invite_mode: false, legs: [{} as never] }),
    );
    expect(message?.operatorHint).toContain('npm run resume a-trip-deadbeef');
  });

  it('offers it to nobody on a deployment other people submit to', () => {
    // A visitor cannot run a command on your machine, and telling them to is
    // worse than saying nothing.
    const message = statusMessage(
      view('interrupted', { invite_mode: true, legs: [{} as never] }),
    );
    expect(message?.operatorHint).toBeUndefined();
  });

  it('offers it on nothing worth resuming', () => {
    expect(
      statusMessage(view('interrupted', { invite_mode: false, legs: [] }))?.operatorHint,
    ).toBeUndefined();
  });
});
