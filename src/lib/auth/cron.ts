/**
 * Cron endpoint authentication (security.md §5): constant-time bearer
 * comparison against CRON_SECRET using timingSafeEqual.
 */
import { timingSafeEqual } from 'node:crypto';

/** Constant-time bearer comparison; false on missing/malformed header. */
export function bearerMatches(header: string | null, secret: string): boolean {
  if (!header) return false;
  const match = header.match(/^Bearer\s+(.+)$/i);
  const providedValue = match?.[1];
  if (!providedValue) return false;
  const provided = Buffer.from(providedValue);
  const expected = Buffer.from(secret);
  if (provided.length !== expected.length) return false;
  return timingSafeEqual(provided, expected);
}
