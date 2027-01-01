/**
 * Incident state machine table tests (ADR-002, plan.md M3): exactly-3
 * failures open, 2-failure flaps do nothing, recovery after 3 successes
 * resolves, counters reset on opposite outcomes.
 */
import { describe, it, expect } from 'vitest';
import {
  evaluateMachine,
  countConsecutive,
  isFailedCheck,
  type CheckRow,
} from '../../src/lib/incidents/machine';

const T0 = 1_770_000_000_000;

function fail(at: number): CheckRow {
  return { checkedAt: T0 + at * 60_000, failed: true };
}
function ok(at: number): CheckRow {
  return { checkedAt: T0 + at * 60_000, failed: false };
}
/** Build rows newest-first from a chronological sequence. */
function newestFirst(seq: CheckRow[]): CheckRow[] {
  return [...seq].reverse();
}

describe('failure classification', () => {
  it.each([
    [null, true], [0, true], [199, true], [400, true], [500, true],
    [200, false], [204, false], [299, false],
  ])('status %s -> failed=%s', (code, failed) => {
    expect(isFailedCheck(code)).toBe(failed);
  });
});

describe('OPEN transitions (3 consecutive failures)', () => {
  it('opens exactly at the 3rd consecutive failure', () => {
    const rows = newestFirst([fail(1), fail(2), fail(3)]);
    const result = evaluateMachine(rows, false);
    expect(result).toEqual({ kind: 'open', startedAt: T0 + 60_000 }); // oldest failure of the run
  });

  it('a longer failure run still opens once, anchored to the run start', () => {
    const rows = newestFirst([fail(1), fail(2), fail(3), fail(4), fail(5)]);
    const result = evaluateMachine(rows, false);
    expect(result).toEqual({ kind: 'open', startedAt: T0 + 60_000 });
  });

  it('2 consecutive failures = flap, no open', () => {
    const rows = newestFirst([ok(0), fail(1), fail(2)]);
    expect(evaluateMachine(rows, false)).toEqual({ kind: 'none' });
  });

  it('failures interrupted by a success reset the counter', () => {
    const rows = newestFirst([fail(1), fail(2), ok(3), fail(4), fail(5)]);
    expect(evaluateMachine(rows, false)).toEqual({ kind: 'none' });
  });

  it('no open + 3 failures earlier in history + latest checks ok -> none', () => {
    const rows = newestFirst([fail(1), fail(2), fail(3), ok(4), ok(5), ok(6)]);
    expect(evaluateMachine(rows, false)).toEqual({ kind: 'none' });
  });

  it('already open + more failures -> no second open', () => {
    const rows = newestFirst([fail(1), fail(2), fail(3)]);
    expect(evaluateMachine(rows, true)).toEqual({ kind: 'none' });
  });
});

describe('RESOLVE transitions (3 consecutive successes after open)', () => {
  it('resolves exactly at the 3rd consecutive success', () => {
    const rows = newestFirst([fail(0), ok(1), ok(2), ok(3)]);
    const result = evaluateMachine(rows, true);
    expect(result).toEqual({ kind: 'resolve', resolvedAt: T0 + 3 * 60_000 }); // confirmation moment
  });

  it('2 successes after open = still open (no flap resolution)', () => {
    const rows = newestFirst([fail(0), fail(0.5), ok(1), ok(2)]);
    expect(evaluateMachine(rows, true)).toEqual({ kind: 'none' });
  });

  it('successes interrupted by a failure keep the incident open', () => {
    const rows = newestFirst([fail(0), ok(1), ok(2), fail(3), ok(4), ok(5)]);
    expect(evaluateMachine(rows, true)).toEqual({ kind: 'none' });
  });

  it('no open incident + successes -> none', () => {
    const rows = newestFirst([ok(1), ok(2), ok(3)]);
    expect(evaluateMachine(rows, false)).toEqual({ kind: 'none' });
  });
});

describe('recovery edge cases', () => {
  it('open with a long failure run, then mixed, then 3 clean successes -> resolve', () => {
    const seq = [fail(1), fail(2), fail(3), fail(4), ok(5), fail(6), ok(7), ok(8), ok(9), ok(10)];
    const rows = newestFirst(seq);
    expect(evaluateMachine(rows, true)).toEqual({ kind: 'resolve', resolvedAt: T0 + 9 * 60_000 });
  });

  it('empty history -> none', () => {
    expect(evaluateMachine([], false)).toEqual({ kind: 'none' });
    expect(evaluateMachine([], true)).toEqual({ kind: 'none' });
  });
});

describe('consecutive counters', () => {
  it('counts the leading run and stops at the opposite outcome', () => {
    expect(countConsecutive(newestFirst([fail(1), fail(2), fail(3)]))).toEqual({ failed: 3, ok: 0 });
    expect(countConsecutive(newestFirst([ok(1), ok(2), ok(3)]))).toEqual({ failed: 0, ok: 3 });
    expect(countConsecutive(newestFirst([fail(1), fail(2), fail(3), ok(4)]))).toEqual({ failed: 0, ok: 1 });
    expect(countConsecutive(newestFirst([ok(1), ok(2), fail(3)]))).toEqual({ failed: 1, ok: 0 });
    expect(countConsecutive([])).toEqual({ failed: 0, ok: 0 });
  });
});
