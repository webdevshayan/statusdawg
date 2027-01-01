/**
 * Incident state machine (ADR-002). Pure, stateless logic: the counters are
 * derived from the `checks` table each tick, so it works serverless.
 *
 * - Failure = status_code null OR non-2xx final status.
 * - OPEN on 3 consecutive failures when no incident is open.
 * - RESOLVE on 3 consecutive successes when one is open.
 * - Any opposite outcome resets the consecutive counter (flaps < 3 do
 *   nothing).
 */
export const CONSECUTIVE_THRESHOLD = 3;

export type CheckFailure = boolean; // true = failed check

/** A check row as consumed by the state machine (newest first). */
export interface CheckRow {
  checkedAt: number;
  failed: boolean;
}

export type MachineTransition =
  | { kind: 'none' }
  | { kind: 'open'; startedAt: number }
  | { kind: 'resolve'; resolvedAt: number };

/**
 * Decide the transition for a component.
 *
 * @param rows  Recent checks for the component, NEWEST first (index 0 is the
 *              latest check). The function walks back until the opposite
 *              outcome is seen, so callers may pass a bounded window.
 * @param hasOpenIncident  Whether an unresolved incident already exists.
 */
export function evaluateMachine(rows: CheckRow[], hasOpenIncident: boolean): MachineTransition {
  if (rows.length === 0) return { kind: 'none' };
  const consecutive = countConsecutive(rows);
  if (!hasOpenIncident && consecutive.failed >= CONSECUTIVE_THRESHOLD) {
    // started_at = oldest check of the current consecutive-failure run.
    const firstFailure = rows[consecutive.failed - 1];
    if (!firstFailure) return { kind: 'none' };
    return { kind: 'open', startedAt: firstFailure.checkedAt };
  }
  if (hasOpenIncident && consecutive.ok >= CONSECUTIVE_THRESHOLD) {
    // resolved_at = moment recovery was CONFIRMED: the 3rd chronological
    // success of the run (index run-3 in newest-first order).
    const confirmed = rows[consecutive.ok - CONSECUTIVE_THRESHOLD];
    if (!confirmed) return { kind: 'none' };
    return { kind: 'resolve', resolvedAt: confirmed.checkedAt };
  }
  return { kind: 'none' };
}

export interface ConsecutiveCounts {
  failed: number;
  ok: number;
}

/**
 * Count consecutive failures/successes ending at the newest check, stopping
 * at the first opposite outcome (ADR-002 counter reset semantics).
 */
export function countConsecutive(rows: CheckRow[]): ConsecutiveCounts {
  const first = rows[0];
  if (!first) return { failed: 0, ok: 0 };
  const firstFailed = first.failed;
  let count = 0;
  for (const row of rows) {
    if (row.failed !== firstFailed) break;
    count += 1;
  }
  return firstFailed ? { failed: count, ok: 0 } : { failed: 0, ok: count };
}

/** Map a stored check row (status_code nullable) to the machine's input. */
export function isFailedCheck(statusCode: number | null): boolean {
  return statusCode === null || statusCode < 200 || statusCode >= 300;
}
