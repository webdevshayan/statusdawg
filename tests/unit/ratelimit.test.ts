/**
 * Token bucket rate limiter (contracts/api.md rate-limit table). All tests
 * use the injected clock — no sleeps in CI.
 */
import { describe, it, expect, beforeEach } from 'vitest';
import { consumeToken, __resetRateLimits, LIMITS } from '../../src/lib/http/ratelimit';

let now = 0;

beforeEach(() => {
  now = 0;
  __resetRateLimits(() => now);
});

describe('token bucket semantics', () => {
  it('allows up to capacity, then blocks', () => {
    for (let i = 0; i < 10; i += 1) {
      expect(consumeToken('login', LIMITS.login).allowed).toBe(true);
    }
    expect(consumeToken('login', LIMITS.login).allowed).toBe(false);
  });

  it('refills over time per the window (10/min: one token per 6s)', () => {
    for (let i = 0; i < 10; i += 1) consumeToken('login', LIMITS.login);
    expect(consumeToken('login', LIMITS.login).allowed).toBe(false);
    now = 6000; // exactly one token refilled
    expect(consumeToken('login', LIMITS.login).allowed).toBe(true);
    expect(consumeToken('login', LIMITS.login).allowed).toBe(false);
  });

  it('full refill after a whole window', () => {
    for (let i = 0; i < 5; i += 1) consumeToken('register', LIMITS.register);
    expect(consumeToken('register', LIMITS.register).allowed).toBe(false);
    now = 60 * 60 * 1000; // 1h later
    expect(consumeToken('register', LIMITS.register).allowed).toBe(true);
  });

  it('buckets are independent per key', () => {
    for (let i = 0; i < 10; i += 1) consumeToken('login:a', LIMITS.login);
    expect(consumeToken('login:a', LIMITS.login).allowed).toBe(false);
    expect(consumeToken('login:b', LIMITS.login).allowed).toBe(true);
  });

  it('reports retryAfter of at least 1 second when blocked', () => {
    for (let i = 0; i < 10; i += 1) consumeToken('login', LIMITS.login);
    const result = consumeToken('login', LIMITS.login);
    expect(result.allowed).toBe(false);
    expect(result.retryAfterSec).toBeGreaterThanOrEqual(1);
    expect(result.retryAfterSec).toBeLessThanOrEqual(60);
  });

  it('never exceeds capacity (no token hoarding while idle)', () => {
    consumeToken('verify', LIMITS.verify); // 19 left
    now = 10 * 60 * 60 * 1000;
    const first = consumeToken('verify', LIMITS.verify);
    expect(first.allowed).toBe(true);
    expect(first.remaining).toBe(LIMITS.verify.capacity - 1);
  });

  it('register is 5/hour and subscribe 5/hour per contract', () => {
    expect(LIMITS.register).toEqual({ capacity: 5, windowMs: 3_600_000 });
    expect(LIMITS.subscribe).toEqual({ capacity: 5, windowMs: 3_600_000 });
    expect(LIMITS.verify).toEqual({ capacity: 20, windowMs: 3_600_000 });
    // Orchestrator decision 1: login 10/min/IP.
    expect(LIMITS.login).toEqual({ capacity: 10, windowMs: 60_000 });
    expect(LIMITS.crud).toEqual({ capacity: 60, windowMs: 60_000 });
  });
});
