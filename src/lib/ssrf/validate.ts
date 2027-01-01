/**
 * Full SSRF validation (contracts/security.md §1 / ADR-001): URL surface +
 * DNS resolution + CIDR blocklist. Runs at component write time (422
 * `invalid_check_url`) and before every request/redirect hop (failed check).
 * DNS is re-resolved per hop by the fetcher — this module never caches.
 */
import { isBlockedIp, isIpLiteral } from './ip.ts';
import { defaultResolver, type DnsResolver, type ResolvedAddress } from './resolver.ts';
import { checkUrlSurface, InvalidCheckUrlError, type UrlCheckResult } from './url.ts';

export interface ValidatedTarget {
  url: URL;
  /** All resolved addresses; every one passed the blocklist. */
  addresses: ResolvedAddress[];
  /** First address that passed — the connect target (no rebinding window). */
  connectIp: string;
}

export type ValidateResult =
  | { ok: true; target: ValidatedTarget }
  | { ok: false; reason: string };

/**
 * Validate a check URL end-to-end: scheme/userinfo surface, then resolve
 * DNS (A + AAAA) and reject if ANY record is in a blocked range. IP-literal
 * hosts skip DNS. Fails closed: DNS errors are rejections, not bypasses.
 */
export async function validateCheckUrl(
  rawUrl: string,
  resolve: DnsResolver = defaultResolver,
): Promise<ValidateResult> {
  const surface: UrlCheckResult = checkUrlSurface(rawUrl);
  if (!surface.ok) return { ok: false, reason: surface.reason };
  const url = surface.url;
  const host = url.hostname.replace(/^\[|\]$/g, '');

  let addresses: ResolvedAddress[];
  if (isIpLiteral(host)) {
    addresses = [{ address: host, family: host.includes(':') ? 6 : 4 }];
  } else {
    try {
      addresses = await resolve(host);
    } catch {
      return { ok: false, reason: 'check_url host could not be resolved' };
    }
    if (addresses.length === 0) {
      return { ok: false, reason: 'check_url host has no DNS records' };
    }
  }

  const blocked = addresses.find((a) => isBlockedIp(a.address));
  if (blocked) {
    return { ok: false, reason: 'check_url resolves to a blocked address' };
  }
  const first = addresses[0];
  if (!first) return { ok: false, reason: 'check_url host has no DNS records' };
  return { ok: true, target: { url, addresses, connectIp: first.address } };
}

/**
 * Write-time validation: throws InvalidCheckUrlError so route handlers can
 * map it to 422 `invalid_check_url` (contracts/api.md).
 */
export async function assertCheckUrlWritable(
  rawUrl: string,
  resolve: DnsResolver = defaultResolver,
): Promise<URL> {
  const result = await validateCheckUrl(rawUrl, resolve);
  if (!result.ok) throw new InvalidCheckUrlError(result.reason);
  return result.target.url;
}
