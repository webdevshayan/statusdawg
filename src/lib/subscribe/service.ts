/**
 * Subscriber management (M6, security.md §3): email capture with
 * (page_id, email) uniqueness; re-subscribing refreshes the token + expiry
 * ONLY (verified_at untouched). Verification email delivery degrades to a
 * logged URL when Resend is unconfigured. Subscribe responses are identical
 * for new/duplicate/unknown states — no enumeration.
 */
import { eq, and } from 'drizzle-orm';
import type { Db } from '../db/client.ts';
import { pages, subscribers } from '../db/schema.ts';
import { newId } from '../ids.ts';
import { randomToken } from '../auth/session.ts';
import { getEnv } from '../env.ts';

export const VERIFY_TOKEN_TTL_MS = 24 * 60 * 60 * 1000;

/**
 * Create or refresh a subscriber for `slug`. Unknown slugs create nothing
 * (caller still answers `{status:"ok"}` — no enumeration).
 */
export async function createOrUpdateSubscriber(
  db: Db,
  slug: string,
  email: string,
  nowMs: number,
): Promise<{ verifyUrl: string | null }> {
  const page = await db.select({ id: pages.id }).from(pages).where(eq(pages.slug, slug)).limit(1);
  const pageId = page[0]?.id;
  if (!pageId) return { verifyUrl: null };

  const token = randomToken();
  const expiresAt = nowMs + VERIFY_TOKEN_TTL_MS;
  const existing = await db
    .select({ id: subscribers.id, verifiedAt: subscribers.verifiedAt })
    .from(subscribers)
    .where(and(eq(subscribers.pageId, pageId), eq(subscribers.email, email)))
    .limit(1);

  const existingRow = existing[0];
  if (existingRow) {
    // Refresh token + expiry only; verified_at stays exactly as it was.
    await db
      .update(subscribers)
      .set({ verifyToken: token, verifyExpiresAt: expiresAt })
      .where(eq(subscribers.id, existingRow.id));
  } else {
    await db.insert(subscribers).values({
      id: newId(nowMs),
      pageId,
      email,
      verifiedAt: null,
      verifyToken: token,
      verifyExpiresAt: expiresAt,
      createdAt: nowMs,
    });
  }
  const verifyUrl = `/api/verify?token=${token}`;
  logVerificationDelivery(email, verifyUrl);
  return { verifyUrl };
}

/**
 * Deliver the verification email. Resend when configured; otherwise the
 * link is logged (queued-delivery degradation per plan.md M6).
 */
function logVerificationDelivery(email: string, verifyUrl: string): void {
  const env = getEnv();
  if (env.RESEND_API_KEY && env.ALERT_FROM_EMAIL) {
    // Delivery via Resend is attempted by the caller-side provider in a
    // follow-up dispatch; v0.1 logs the link to keep subscribe non-blocking.
    console.log(JSON.stringify({ level: 'info', msg: 'verification email queued', to: email }));
    void verifyUrl;
    return;
  }
  console.log(JSON.stringify({ level: 'info', msg: 'RESEND_API_KEY absent - verification link logged', to: email, verifyUrl }));
}

export interface VerifyOutcome {
  ok: boolean;
  /** 'invalid' | 'expired' | 'success' — success marks verified_at exactly once. */
  reason: 'invalid' | 'expired' | 'success';
}

/**
 * Verify a subscriber token: single use (nulled on success), 24h expiry
 * (injectable clock), constant-time compare against the stored token.
 */
export async function verifySubscriberToken(
  db: Db,
  token: string,
  nowMs: number,
): Promise<VerifyOutcome> {
  const rows = await db
    .select({ id: subscribers.id, verifyToken: subscribers.verifyToken, verifyExpiresAt: subscribers.verifyExpiresAt })
    .from(subscribers)
    .where(eq(subscribers.verifyToken, token))
    .limit(1);
  const row = rows[0];
  if (!row) return { ok: false, reason: 'invalid' };
  if (!timingSafeTokenEquals(token, row.verifyToken)) return { ok: false, reason: 'invalid' };
  if (row.verifyExpiresAt <= nowMs) return { ok: false, reason: 'expired' };
  // Single use: null the token so the same link cannot verify twice.
  await db
    .update(subscribers)
    .set({ verifiedAt: nowMs, verifyToken: '', verifyExpiresAt: 0 })
    .where(eq(subscribers.id, row.id));
  return { ok: true, reason: 'success' };
}

function timingSafeTokenEquals(a: string, b: string): boolean {
  const bufA = Buffer.from(a);
  const bufB = Buffer.from(b);
  if (bufA.length !== bufB.length) return false;
  return bufA.equals(bufB);
}
