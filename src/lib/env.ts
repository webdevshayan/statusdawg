/**
 * Environment contract validation (plan.md). Parsed and validated once at
 * module load — the app fails fast with a message naming every missing var.
 * Never includes secret values in error messages (security.md §5).
 */
import { z } from 'zod';

const REQUIRED_VARS = ['DATABASE_URL', 'AUTH_SECRET', 'CRON_SECRET'] as const;

const schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  DATABASE_URL: z.string().min(1, 'DATABASE_URL must be a libsql URL (file: or libsql/https/wss)'),
  DATABASE_AUTH_TOKEN: z.string().min(1).optional(),
  AUTH_SECRET: z.string().min(32, 'AUTH_SECRET must be at least 32 characters'),
  CRON_SECRET: z.string().min(16, 'CRON_SECRET must be at least 16 characters'),
  OPENROUTER_API_KEY: z.string().min(1).optional(),
  RESEND_API_KEY: z.string().min(1).optional(),
  ALERT_FROM_EMAIL: z.string().min(1).optional(),
  LLM_BASE_URL: z.string().url().default('https://openrouter.ai/api/v1'),
  LLM_MODEL: z.string().min(1).default('openai/gpt-4o-mini'),
  /** Hard-capped at the 10s summary budget (orchestrator decision 2). */
  LLM_TIMEOUT_MS: z.coerce.number().int().min(100).max(10000).default(10000),
});

export type Env = z.infer<typeof schema>;

/**
 * Validate process.env into a typed Env. Throws an Error listing every
 * missing/invalid variable by NAME only. DATABASE_AUTH_TOKEN is required for
 * remote (non file:) URLs — local/test file: databases need no credentials
 * (orchestrator decision 3).
 */
export function validateEnv(source: NodeJS.ProcessEnv = process.env): Env {
  const parsed = schema.safeParse(source);
  if (!parsed.success) {
    const problems = parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`);
    throw new Error(
      `Invalid environment configuration — ${problems.join('; ')}. ` +
        'See .env.example for the full variable list.',
    );
  }
  const env = parsed.data;
  if (!env.DATABASE_URL.startsWith('file:') && !env.DATABASE_AUTH_TOKEN) {
    throw new Error(
      'Invalid environment configuration — DATABASE_AUTH_TOKEN is required ' +
        'when DATABASE_URL is a remote libsql URL. See .env.example.',
    );
  }
  return env;
}

/** Lazily-validated singleton so tests can re-validate with fresh process.env. */
let cached: Env | null = null;

/** Get the validated env (cached). Throws on first call if config is invalid. */
export function getEnv(): Env {
  cached ??= validateEnv();
  return cached;
}

/** Reset the cached env (test seam only). */
export function resetEnvCache(): void {
  cached = null;
}

export function assertRequiredVarNames(): readonly string[] {
  return REQUIRED_VARS;
}
