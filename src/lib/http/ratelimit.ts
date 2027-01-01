/**
 * In-memory token bucket rate limiter (contracts/api.md). Per-instance at
 * v0.1 (plan.md known risks). The clock is injectable so tests never sleep.
 */
export interface RateLimitOptions {
  /** Bucket capacity (max burst). */
  capacity: number;
  /** Refill rate: capacity tokens per `windowMs`. */
  windowMs: number;
}

export interface RateLimitResult {
  allowed: boolean;
  remaining: number;
  retryAfterSec: number;
}

interface Bucket {
  tokens: number;
  lastRefillMs: number;
}

const buckets = new Map<string, Bucket>();

/**
 * Consume one token from the bucket for `key`. `nowMs` injectable; a test
 * seam (`__setRateLimitClock`) overrides the default clock globally.
 */
let clockOverride: (() => number) | null = null;

function now(): number {
  return clockOverride ? clockOverride() : Date.now();
}

/** Take one token. Returns whether the request is allowed. */
export function consumeToken(key: string, options: RateLimitOptions): RateLimitResult {
  const t = now();
  let bucket = buckets.get(key);
  if (!bucket) {
    bucket = { tokens: options.capacity, lastRefillMs: t };
    buckets.set(key, bucket);
  }
  const elapsed = Math.max(0, t - bucket.lastRefillMs);
  const refill = (elapsed / options.windowMs) * options.capacity;
  bucket.tokens = Math.min(options.capacity, bucket.tokens + refill);
  bucket.lastRefillMs = t;
  if (bucket.tokens < 1) {
    const deficit = 1 - bucket.tokens;
    return {
      allowed: false,
      remaining: 0,
      retryAfterSec: Math.max(1, Math.ceil((deficit / options.capacity) * (options.windowMs / 1000))),
    };
  }
  bucket.tokens -= 1;
  return { allowed: true, remaining: Math.floor(bucket.tokens), retryAfterSec: 0 };
}

/** Test/ops seam: clear all buckets and (optionally) pin the clock. */
export function __resetRateLimits(clock?: () => number): void {
  buckets.clear();
  clockOverride = clock ?? null;
}

/** Rate limit presets from contracts/api.md (login per orchestrator decision 1). */
export const LIMITS = {
  register: { capacity: 5, windowMs: 60 * 60 * 1000 },
  login: { capacity: 10, windowMs: 60 * 1000 },
  subscribe: { capacity: 5, windowMs: 60 * 60 * 1000 },
  verify: { capacity: 20, windowMs: 60 * 60 * 1000 },
  crud: { capacity: 60, windowMs: 60 * 1000 },
} as const;
