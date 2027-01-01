/**
 * Unit gates for scrypt passwords (contracts/data.md format) and HMAC
 * session tokens (orchestrator decision 1).
 */
import { describe, it, expect } from 'vitest';
import { hashPassword, verifyPassword, normalizeEmail, isPasswordValid } from '../../src/lib/auth/password';
import {
  createSessionToken,
  verifySessionToken,
  parseCookies,
  sessionSetCookie,
  clearSessionCookie,
  randomToken,
} from '../../src/lib/auth/session';

const SECRET = 'h'.repeat(64);
const NOW = 1_770_000_000_000;

describe('scrypt password hashing', () => {
  it('produces the pinned scrypt$salt$hash format', async () => {
    const hash = await hashPassword('correct horse battery');
    const parts = hash.split('$');
    expect(parts).toHaveLength(3);
    expect(parts[0]).toBe('scrypt');
    expect(parts[1]).toMatch(/^[0-9a-f]{32}$/); // 16-byte hex salt
    expect(parts[2]).toMatch(/^[0-9a-f]{128}$/); // 64-byte hex hash
  });

  it('verifies the right password and rejects the wrong one', async () => {
    const hash = await hashPassword('hunter2hunter2');
    expect(await verifyPassword('hunter2hunter2', hash)).toBe(true);
    expect(await verifyPassword('hunter3hunter3', hash)).toBe(false);
  });

  it('uses a fresh salt per call', async () => {
    const a = await hashPassword('same-password');
    const b = await hashPassword('same-password');
    expect(a).not.toBe(b);
  });

  it('verifies false for malformed stored hashes instead of throwing', async () => {
    expect(await verifyPassword('x', 'not-a-hash')).toBe(false);
    expect(await verifyPassword('x', 'md5$deadbeef$deadbeef')).toBe(false);
  });

  it('enforces the 8-char minimum policy', () => {
    expect(isPasswordValid('12345678')).toBe(true);
    expect(isPasswordValid('1234567')).toBe(false);
  });

  it('normalizes emails lowercase and validates format', () => {
    expect(normalizeEmail('  User@Example.COM ')).toBe('user@example.com');
    expect(normalizeEmail('nope')).toBeNull();
    expect(normalizeEmail('nope@nope')).toBeNull();
  });
});

describe('HMAC session tokens', () => {
  it('round-trips a valid token', () => {
    const token = createSessionToken('user-1', SECRET, NOW);
    const payload = verifySessionToken(token, SECRET, NOW + 1000);
    expect(payload).toEqual({ uid: 'user-1', iat: NOW, exp: NOW + 7 * 24 * 60 * 60 * 1000 });
  });

  it('rejects tampered payloads and wrong secrets', () => {
    const token = createSessionToken('user-1', SECRET, NOW);
    expect(verifySessionToken(`${token}x`, SECRET, NOW)).toBeNull();
    expect(verifySessionToken(token, 'y'.repeat(64), NOW)).toBeNull();
  });

  it('rejects expired tokens', () => {
    const token = createSessionToken('user-1', SECRET, NOW);
    expect(verifySessionToken(token, SECRET, NOW + 7 * 24 * 60 * 60 * 1000 + 1)).toBeNull();
  });

  it('session cookie carries HttpOnly, Secure, SameSite=Lax (security.md §6)', () => {
    const cookie = sessionSetCookie('user-1', SECRET, NOW);
    expect(cookie).toContain('HttpOnly');
    expect(cookie).toContain('Secure');
    expect(cookie).toContain('SameSite=Lax');
    expect(cookie).toMatch(/^sd_session=v1\./);
  });

  it('clear cookie zeroes Max-Age', () => {
    expect(clearSessionCookie()).toContain('Max-Age=0');
  });

  it('parses cookie headers', () => {
    const cookies = parseCookies('a=1; sd_session=v1.abc.def');
    expect(cookies.a).toBe('1');
    expect(cookies.sd_session).toBe('v1.abc.def');
  });

  it('produces a 32-byte hex token', () => {
    expect(randomToken()).toMatch(/^[0-9a-f]{64}$/);
  });
});
