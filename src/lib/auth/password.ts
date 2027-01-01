/**
 * scrypt password hashing pinned to contracts/data.md params:
 * N=16384, r=8, p=1, format `scrypt$salt$hash` (salt: 16-byte hex).
 */
import { randomBytes, scrypt as scryptCb, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';

const scrypt = promisify(scryptCb) as (
  password: string | Buffer,
  salt: string | Buffer,
  keylen: number,
  options: { N: number; r: number; p: number },
) => Promise<Buffer>;

const KEYLEN = 64;
const SCRYPT_PARAMS = { N: 16384, r: 8, p: 1 } as const;

/** Hash a plaintext password into the pinned `scrypt$salt$hash` format. */
export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16).toString('hex');
  const hash = await scrypt(password, salt, KEYLEN, SCRYPT_PARAMS);
  return `scrypt$${salt}$${hash.toString('hex')}`;
}

/**
 * Verify a password against a stored hash. Timing-safe; returns false for
 * malformed stored hashes instead of throwing (defensive).
 */
export async function verifyPassword(
  password: string,
  stored: string,
): Promise<boolean> {
  const parts = stored.split('$');
  if (parts.length !== 3 || parts[0] !== 'scrypt') return false;
  const [, salt, hashHex] = parts as [string, string, string];
  try {
    const expected = Buffer.from(hashHex, 'hex');
    const actual = await scrypt(password, salt, expected.length, SCRYPT_PARAMS);
    return expected.length === actual.length && timingSafeEqual(expected, actual);
  } catch {
    return false;
  }
}

/** Password policy: at least 8 characters (contracts/api.md register). */
export function isPasswordValid(password: string): boolean {
  return password.length >= 8;
}

/** Email policy: lowercase-normalized `^\S+@\S+\.\S+$` (contracts/data.md). */
export function normalizeEmail(email: string): string | null {
  const normalized = email.trim().toLowerCase();
  return /^\S+@\S+\.\S+$/.test(normalized) ? normalized : null;
}
