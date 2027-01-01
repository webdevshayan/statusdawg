/**
 * Default HTTP transport for the check engine. Performs exactly ONE request
 * (redirects are handled by the fetcher so each hop re-validates). Connects
 * to the SSRF-validated IP via the `host`/lookup options while keeping the
 * correct Host header and TLS SNI for the original hostname.
 */
import http from 'node:http';
import https from 'node:https';

export interface TransportResponse {
  status: number;
  headers: Headers;
}

interface RequestOptions {
  url: URL;
  connectIp: string;
  timeoutMs: number;
}

/**
 * Issue a single GET to `url`, connecting to `connectIp` (pre-validated),
 * with a hard timeout. The response body is never read (no parsing in
 * v0.1). Rejects with an Error on timeout/DNS/socket failure.
 */
export function performRequest(options: RequestOptions): Promise<TransportResponse> {
  const { url, connectIp, timeoutMs } = options;
  const isHttps = url.protocol === 'https:';
  const mod = isHttps ? https : http;
  const port = url.port ? Number(url.port) : isHttps ? 443 : 80;

  return new Promise((resolvePromise, rejectPromise) => {
    let settled = false;
    const done = (fn: () => void) => {
      if (!settled) { settled = true; fn(); }
    };

    const req = mod.request(
      {
        host: connectIp,
        port,
        path: `${url.pathname}${url.search}`,
        method: 'GET',
        servername: isHttps ? url.hostname : undefined,
        headers: { Host: url.host, 'User-Agent': 'statusdawg-checker/0.1', Accept: '*/*' },
        timeout: timeoutMs,
        setHost: false,
      },
      (res) => {
        const headers = new Headers();
        for (const [name, value] of Object.entries(res.headers)) {
          if (typeof value === 'string') headers.set(name, value);
          else if (Array.isArray(value)) headers.set(name, value.join(', '));
        }
        const status = res.statusCode ?? 0;
        // No body parsing in v0.1 — discard immediately.
        res.destroy();
        done(() => resolvePromise({ status, headers }));
      },
    );

    req.setTimeout(timeoutMs, () => {
      req.destroy(new Error('request timeout'));
    });
    req.on('error', (err) => {
      done(() => rejectPromise(err instanceof Error ? err : new Error(String(err))));
    });
    req.end();
  });
}

/** CheckTransport adapter matching the fetcher's seam. */
export const defaultTransport = (
  target: { url: URL; connectIp: string },
  timeoutMs: number,
): Promise<TransportResponse> => performRequest({ ...target, timeoutMs });
