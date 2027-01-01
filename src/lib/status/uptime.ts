/**
 * 30-day uptime math (plan.md M5, orchestrator decision 5): the window is
 * [now - 30d, now]; checks STRICTLY OLDER than 30d are excluded (boundary
 * kept). uptime% = 2xx-final checks / total checks in window, 2dp.
 */
export const UPTIME_WINDOW_MS = 30 * 24 * 60 * 60 * 1000;

export interface UptimeCheck {
  checkedAt: number;
  /** 2xx-final success; null status_code or non-2xx = downtime. */
  statusCode: number | null;
}

export interface UptimeResult {
  /** null when the window contains no checks (never claim 100% without data). */
  uptimePct: number | null;
  totalChecks: number;
  okChecks: number;
}

/** Filter the checks that fall inside the 30d window ending at nowMs. */
export function windowChecks(checks: UptimeCheck[], nowMs: number): UptimeCheck[] {
  const windowStart = nowMs - UPTIME_WINDOW_MS;
  // Strictly older than 30d excluded: checked_at >= now - 30d is kept.
  return checks.filter((c) => c.checkedAt >= windowStart && c.checkedAt <= nowMs);
}

function isOk(statusCode: number | null): boolean {
  return statusCode !== null && statusCode >= 200 && statusCode < 300;
}

/** Compute uptime over the 30d window. Rounded to 2 decimals; null when empty. */
export function computeUptime(checks: UptimeCheck[], nowMs: number): UptimeResult {
  const inWindow = windowChecks(checks, nowMs);
  const total = inWindow.length;
  const ok = inWindow.filter((c) => isOk(c.statusCode)).length;
  if (total === 0) return { uptimePct: null, totalChecks: 0, okChecks: 0 };
  const pct = (ok / total) * 100;
  return { uptimePct: Math.round(pct * 100) / 100, totalChecks: total, okChecks: ok };
}
