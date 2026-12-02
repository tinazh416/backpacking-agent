/**
 * The coverage summary and the grid come from one function, so they must
 * agree cell for cell. Display labels are for people; the vocabulary is not
 * touched.
 */

import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { computeCoverage, displayLabel, summarizeCoverage } from '../src/data/coverage.js';
import { openTrip } from '../src/data/trips.js';
import { getCoverage } from '../src/mcp/tools-trip.js';
import { REPO_ROOT } from '../src/mcp/context.js';
import { EQUIPMENT_SLOTS, SLOT_DEFS } from '../src/types.js';

const cov = computeCoverage(openTrip('trip-learn-french-and-ski'));
const summary = summarizeCoverage(cov);

describe('what the trip is missing', () => {
  it('lists exactly the slots that have a gap cell or are matched but short', () => {
    const expected = new Set(cov.cells
      .filter((c) => c.status === 'gap' || (c.status === 'matched' && (c.shortfall ?? 0) > 0))
      .map((c) => c.slot));
    expect(new Set(summary.map((m) => m.slot))).toEqual(expected);
  });

  it('counts each gap\'s days from the grid\'s own cells, and splits them by leg', () => {
    for (const m of summary.filter((x) => x.kind === 'gap')) {
      const cells = cov.cells.filter((c) => c.slot === m.slot && c.status === 'gap');
      expect(m.days).toBe(cells.length);
      expect(m.legs.reduce((n, l) => n + l.days, 0)).toBe(m.days);
    }
  });

  it('puts gaps before shortfalls, most days first', () => {
    const kinds = summary.map((m) => m.kind);
    expect(kinds.indexOf('short')).toBeGreaterThan(kinds.lastIndexOf('gap'));
    const gapDays = summary.filter((m) => m.kind === 'gap').map((m) => m.days);
    expect(gapDays).toEqual([...gapDays].sort((a, b) => b - a));
  });

  it('is what get_coverage returns as missing_summary', () => {
    const tool = getCoverage({ stateDir: join(REPO_ROOT, 'state'), warehouseFile: '', sqlDir: '' }, { tripId: 'trip-learn-french-and-ski' });
    expect('missing_summary' in tool && tool.missing_summary).toEqual(summary);
  });
});

describe('labels', () => {
  it('shows SLOT_DEFS\' label with a capital, and keeps the vocabulary name beside it', () => {
    for (const s of cov.slots) {
      expect((EQUIPMENT_SLOTS as readonly string[]).includes(s.slot)).toBe(true);
      expect(s.display).toBe(displayLabel(s.slot));
      expect(s.display.toLowerCase()).toBe(SLOT_DEFS[s.slot].label.toLowerCase());
    }
  });

  it('gives every leg a distinct header, adding dates where two share a place', () => {
    const labels = cov.legs.map((l) => l.label);
    expect(new Set(labels).size).toBe(labels.length);
    expect(labels).toContain('Annecy, 12-18 Dec');
    expect(labels).toContain('Annecy, 19-26 Dec');
    expect(cov.legs.reduce((n, l) => n + l.days, 0)).toBe(cov.days.length);
  });
});
