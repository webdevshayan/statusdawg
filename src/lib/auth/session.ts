/**
 * Auth/session (orchestrator decision 1): HMAC-signed session cookie —
 * HttpOnly, Secure, SameSite=Lax — rotated on every login. No Auth.js.
 * The signature is verified with timingSafeEqual; expired sessions fail.
 */
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

export const SESSION_COOKIE = 'sd_session';
/** Session lifetime: 7 days. */
const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;

export interface SessionPayload {
  uid: string;
  iat: number;
  exp: number;
}

function b64urlEncode(text: string): string {
  return Buffer.from(text, 'utf8').toString('base64url');
}

function b64urlDecode(value: string): string {
  return Buffer.from(value, 'base64url').toString('utf8');
}

function hmac(value: string, secret: string): string {
  return createHmac('sha256', secret).update(value).digest('base64url');
}

/** Serialize + sign a session for `uid`. `nowMs`/`ttlMs` injectable for tests. */
export function createSessionToken(
  uid: string,
  secret: string,
  nowMs: number = Date.now(),
  ttlMs: number = SESSION_TTL_MS,
): string {
  const payload: SessionPayload = { uid, iat: nowMs, exp: nowMs + ttlMs };
  const body = b64urlEncode(JSON.stringify(payload));
  return `v1.${body}.${hmac(body, secret)}`;
}

/**
 * Verify a session token: signature (timing-safe) + expiry. Returns the
 * payload, or null on tampering/expiry/malformation.
 */
export function verifySessionToken(
  token: string | undefined,
  secret: string,
  nowMs: number = Date.now(),
): SessionPayload | null {
  if (!token) return null;
  const parts = token.split('.');
  if (parts.length !== 3 || parts[0] !== 'v1') return null;
  const [, body, sig] = parts as [string, string, string];
  const expected = Buffer.from(hmac(body, secret));
  const actual = Buffer.from(sig);
  if (expected.length !== actual.length || !timingSafeEqual(expected, actual)) return null;
  try {
    const payload = JSON.parse(b64urlDecode(body)) as SessionPayload;
    if (typeof payload.uid !== 'string' || typeof payload.exp !== 'number') return null;
    if (payload.exp <= nowMs) return null;
    return payload;
  } catch {
    return null;
  }
}

/** Build the full Set-Cookie value for a session (security.md §6 flags). */
export function sessionSetCookie(
  uid: string,
  secret: string,
  nowMs: number = Date.now(),
): string {
  const token = createSessionToken(uid, secret, nowMs);
  const maxAge = Math.floor(SESSION_TTL_MS / 1000);
  return (
    `${SESSION_COOKIE}=${token}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${maxAge}`
  );
}

/** Build the Set-Cookie value that clears the session cookie. */
export function clearSessionCookie(): string {
  return `${SESSION_COOKIE}=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0`;
}

/** Parse a Cookie header into name -> value pairs. */
export function parseCookies(header: string | null): Record<string, string> {
  const out: Record<string, string> = {};
  if (!header) return out;
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const name = part.slice(0, idx).trim();
    const value = part.slice(idx + 1).trim();
    if (name) out[name] = decodeURIComponent(value);
  }
  return out;
}

/** Extract the current session payload from a Request's Cookie header. */
export function getSessionFromRequest(
  request: Request,
  secret: string,
  nowMs: number = Date.now(),
): SessionPayload | null {
  const cookies = parseCookies(request.headers.get('cookie'));
  return verifySessionToken(cookies[SESSION_COOKIE], secret, nowMs);
}

/** Random token helper (32-byte hex) — subscriber verify tokens, etc. */
export function randomToken(): string {
  return randomBytes(32).toString('hex');
}
