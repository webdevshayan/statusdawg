/**
 * URL validation for user-supplied check URLs (contracts/security.md §1).
 * Applied at component write time AND re-applied at every check request and
 * every redirect hop. DNS/CIDR rules live in validate.ts; this module owns
 * the URL surface: scheme allowlist, userinfo denial, host extraction.
 */

export type UrlCheckResult =
  | { ok: true; url: URL }
  | { ok: false; reason: string };

/**
 * Validate the URL surface of a check target: must be http/https exactly
 * (after lowercasing), must carry no userinfo (credentials), and must have
 * a hostname. `file:`, `data:`, `ftp:` and non-special schemes are denied.
 */
export function checkUrlSurface(raw: string): UrlCheckResult {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return { ok: false, reason: 'check_url is not a valid absolute URL' };
  }
  // Lowercased-scheme comparison catches `HTTP:`, `Http:`, whitespace tricks
  // (URL() trims C0/space, but an embedded tab/newline inside the scheme
  // position is rejected by parse — belt and braces).
  const scheme = url.protocol.toLowerCase();
  if (scheme !== 'http:' && scheme !== 'https:') {
    return { ok: false, reason: 'check_url scheme must be http(s)' };
  }
  if (url.username !== '' || url.password !== '') {
    return { ok: false, reason: 'check_url must not contain credentials (userinfo)' };
  }
  if (url.hostname === '') {
    return { ok: false, reason: 'check_url must include a hostname' };
  }
  return { ok: true, url };
}

/** Error type carrying the api.md code for write-time 422 responses. */
export class InvalidCheckUrlError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'InvalidCheckUrlError';
  }
}
