/**
 * M0 gate: boot fails fast and NAMES the missing var (plan.md M0,
 * security.md §5 — names only, never secret values).
 */
import { describe, it, expect, vi } from 'vitest';

const BASE_ENV: Record<string, string> = {
  NODE_ENV: 'test',
  DATABASE_URL: 'file:/tmp/env-test.db',
  AUTH_SECRET: 'x'.repeat(64),
  CRON_SECRET: 'cron-secret-test-0123456789',
};

function importFreshEnv(): Promise<typeof import('../../src/lib/env')> {
  return import('../../src/lib/env');
}

describe('env validation', () => {
  it('passes with all required vars present', async () => {
    vi.resetModules();
    const saved = { ...process.env };
    Object.assign(process.env, BASE_ENV);
    try {
      const mod = await importFreshEnv();
      expect(() => mod.validateEnv(process.env)).not.toThrow();
    } finally {
      Object.keys(BASE_ENV).forEach((k) => delete process.env[k]);
      Object.assign(process.env, saved);
    }
  });

  it.each([
    ['DATABASE_URL'],
    ['AUTH_SECRET'],
    ['CRON_SECRET'],
  ])('fails naming %s when it is removed', async (missing) => {
    vi.resetModules();
    const saved = { ...process.env };
    Object.assign(process.env, BASE_ENV);
    delete process.env[missing];
    try {
      const mod = await importFreshEnv();
      expect(() => mod.validateEnv(process.env)).toThrow(missing);
    } finally {
      Object.keys(BASE_ENV).forEach((k) => delete process.env[k]);
      Object.assign(process.env, saved);
    }
  });

  it('fails when AUTH_SECRET is shorter than 32 chars (names the var)', async () => {
    vi.resetModules();
    const saved = { ...process.env };
    Object.assign(process.env, BASE_ENV, { AUTH_SECRET: 'short' });
    try {
      const mod = await importFreshEnv();
      expect(() => mod.validateEnv(process.env)).toThrow('AUTH_SECRET');
    } finally {
      Object.keys(BASE_ENV).forEach((k) => delete process.env[k]);
      Object.assign(process.env, saved);
    }
  });

  it('requires DATABASE_AUTH_TOKEN for remote (non file:) URLs', async () => {
    vi.resetModules();
    const saved = { ...process.env };
    Object.assign(process.env, BASE_ENV, { DATABASE_URL: 'libsql://mydb.turso.io', DATABASE_AUTH_TOKEN: '' });
    try {
      const mod = await importFreshEnv();
      expect(() => mod.validateEnv(process.env)).toThrow('DATABASE_AUTH_TOKEN');
    } finally {
      Object.keys(BASE_ENV).forEach((k) => delete process.env[k]);
      Object.assign(process.env, saved);
    }
  });

  it('error messages never contain the secret VALUES (security.md §5)', async () => {
    vi.resetModules();
    const saved = { ...process.env };
    Object.assign(process.env, { NODE_ENV: 'test', DATABASE_URL: 'file:/tmp/x.db', AUTH_SECRET: 'shortsecret', CRON_SECRET: 'super-secret-value-xyz' });
    try {
      const mod = await importFreshEnv();
      try {
        mod.validateEnv(process.env);
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        expect(message).toContain('AUTH_SECRET');
        expect(message).not.toContain('super-secret-value-xyz');
      }
    } finally {
      Object.keys(BASE_ENV).forEach((k) => delete process.env[k]);
      Object.assign(process.env, saved);
    }
  });
});
