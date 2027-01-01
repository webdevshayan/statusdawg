/**
 * SSRF-guarded HTTP fetcher (ADR-001): one logical check = GET the target
 * with max 3 redirects; DNS re-resolved and the full blocklist re-applied
 * at every hop; the transport connects to the *validated* IP only, closing
 * the rebinding window between validation and connect. 30s per-request
 * timeout; latency capped at 30000.
 *
 * The transport is injectable: tests never hit the real network.
 */
import { validateCheckUrl } from './validate.ts';
import { defaultTransport, type TransportResponse } from './transport.ts';

export const CHECK_TIMEOUT_MS = 30_000;
export const MAX_LATENCY_MS = 30_000;
export const MAX_REDIRECTS = 3;

export type CheckTransport = (
  target: { url: URL; connectIp: string },
  timeoutMs: number,
) => Promise<TransportResponse>;

export interface CheckOutcome {
  /** Final HTTP status, or null on network/timeout/blocklist failure. */
  statusCode: number | null;
  latencyMs: number | null;
  /** True when the final response was 2xx (success = final 2xx, plan.md M2). */
  ok: boolean;
  /** Human-facing reason on failure ('' on success). */
  reason: string;
}

interface HopState {
  statusCode: number | null;
  hops: number;
}

function outcome(statusCode: number | null, latencyMs: number, reason: string): CheckOutcome {
  const capped = Math.min(Math.max(0, latencyMs), MAX_LATENCY_MS);
  const ok = statusCode !== null && statusCode >= 200 && statusCode < 300;
  return { statusCode, latencyMs: statusCode === null ? null : capped, ok, reason };
}

function isRedirect(status: number): boolean {
  return [301, 302, 303, 307, 308].includes(status);
}

/** Follow one Location header relative to the current URL. */
export function resolveRedirect(current: URL, location: string): URL | null {
  try {
    return new URL(location, current);
  } catch {
    return null;
  }
}

/**
 * Run one SSRF-guarded check. Every hop re-validates scheme/userinfo and
 * re-resolves DNS through `resolve` (default: real resolver). A redirect
 * into a blocked range aborts the check (recorded as a null-status failure).
 */
export async function runGuardedCheck(
  rawUrl: string,
  deps: { resolve?: Parameters<typeof validateCheckUrl>[1]; transport?: CheckTransport } = {},
): Promise<CheckOutcome> {
  const resolve = deps.resolve;
  const transport = deps.transport ?? defaultTransport;
  const started = Date.now();
  let state: HopState = { statusCode: null, hops: 0 };
  let current = rawUrl;

  for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
    const validated = await validateCheckUrl(current, resolve);
    if (!validated.ok) {
      // security.md rule 6: blocklist/DNS failures (at ANY hop, including a
      // redirect into a blocked range) record status_code null — the check
      // never produced a final HTTP response.
      return outcome(null, Date.now() - started, validated.reason);
    }
    state = { statusCode: state.statusCode, hops: hop };
    let response: TransportResponse;
    try {
      response = await transport(
        { url: validated.target.url, connectIp: validated.target.connectIp },
        CHECK_TIMEOUT_MS,
      );
    } catch (err) {
      const reason = err instanceof Error ? err.message : 'request failed';
      return outcome(state.statusCode, Date.now() - started, reason);
    }
    state.statusCode = response.status;
    if (!isRedirect(response.status)) {
      return outcome(response.status, Date.now() - started, response.status >= 400 ? 'HTTP error status' : '');
    }
    if (hop === MAX_REDIRECTS) {
      return outcome(response.status, Date.now() - started, 'too many redirects');
    }
    const location = response.headers.get('location');
    if (!location) return outcome(response.status, Date.now() - started, 'redirect without location');
    const next = resolveRedirect(validated.target.url, location);
    if (!next) return outcome(response.status, Date.now() - started, 'invalid redirect location');
    current = next.toString();
  }
  return outcome(state.statusCode, Date.now() - started, 'too many redirects');
}
