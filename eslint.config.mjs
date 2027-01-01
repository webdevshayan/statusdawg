import { FlatCompat } from '@eslint/eslintrc';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const compat = new FlatCompat({ baseDirectory: __dirname });

const config = [
  { ignores: ['node_modules/**', '.next/**', 'out/**', 'drizzle/meta/**', 'next-env.d.ts'] },
  ...compat.extends('next/core-web-vitals', 'next/typescript'),
  {
    rules: {
      'no-console': 'error',
    },
  },
  {
    files: ['scripts/**', 'tests/**', 'src/lib/llm/summary.ts', 'src/lib/db/retention.ts', 'src/lib/subscribe/service.ts', 'src/lib/http/envelope.ts', 'src/app/sitemap.ts'],
    rules: {
      'no-console': 'off',
    },
  },
];

export default config;
