/**
 * Uptime window math (plan.md M5 gate: matches a computed fixture exactly;
 * orchestrator decision 5: strictly-older-than-30d excluded).
 */
import { describe, it, expect } from 'vitest';
import { computeUptime, windowChecks, UPTIME_WINDOW_MS, type UptimeCheck } from '../../src/lib/status/uptime';

const NOW = 1_770_000_000_000;
const MIN = 60_000;

function check(minutesAgo: number, code: number | null): UptimeCheck {
  return { checkedAt: NOW - minutesAgo * MIN, statusCode: code };
}

describe('30d window boundaries', () => {
  it('a check exactly 30d old is INCLUDED (boundary kept)', () => {
    const checks = [check(30 * 24 * 60, 200)];
    expect(windowChecks(checks, NOW)).toHaveLength(1);
  });

  it('a check strictly older than 30d is EXCLUDED (orchestrator decision 5)', () => {
    const checks = [check(30 * 24 * 60 + 1, 200), check(10, 200)];
    const inWindow = windowChecks(checks, NOW);
    expect(inWindow).toHaveLength(1);
    expect(inWindow[0]!.checkedAt).toBe(NOW - 10 * MIN);
  });

  it('future-dated rows are excluded', () => {
    const checks = [{ checkedAt: NOW + 1000, statusCode: 200 }];
    expect(windowChecks(checks, NOW)).toHaveLength(0);
  });
});

describe('uptime fixture (exact)', () => {
  it('matches a hand-computed percentage exactly', () => {
    // 3 ok, 1 failed out of 4 in-window + 1 old ok (excluded) => 75%.
    const checks: UptimeCheck[] = [
      check(10, 200),
      check(20, 200),
      check(30, 200),
      check(40, 503),
      check(30 * 24 * 60 + 5, 200), // outside window
    ];
    const result = computeUptime(checks, NOW);
    expect(result.totalChecks).toBe(4);
    expect(result.okChecks).toBe(3);
    expect(result.uptimePct).toBe(75);
  });

  it('rounds to two decimals', () => {
    const checks: UptimeCheck[] = [
      check(1, 200), check(2, 200), check(3, 500),
    ];
    const result = computeUptime(checks, NOW);
    expect(result.uptimePct).toBeCloseTo(66.67, 2);
  });

  it('network errors (null status code) count as downtime', () => {
    const result = computeUptime([check(1, 200), check(2, null)], NOW);
    expect(result.uptimePct).toBe(50);
  });

  it('returns null (not 100%) when the window has no checks', () => {
    const result = computeUptime([], NOW);
    expect(result.uptimePct).toBeNull();
    expect(result.totalChecks).toBe(0);
  });

  it('constant matches the 30-day window', () => {
    expect(UPTIME_WINDOW_MS).toBe(30 * 24 * 60 * 60 * 1000);
  });
});
