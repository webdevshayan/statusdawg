import type { NextConfig } from 'next';

/** CSP for public status pages (contracts/security.md §2). */
export const STATUS_CSP =
  "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; " +
  "img-src 'self' data:; frame-ancestors 'none'";

/**
 * Baseline security headers on EVERY route (QA MED-headers).
 *
 * CSP stays scoped to /status/* on purpose: the App Router streams its RSC
 * flight payload through INLINE <script> tags and hydrates client components
 * (AuthForm, PageCreateForm, ...) without a nonce, so a strict
 * `script-src 'self'` applied app-wide would block Next's bootstrap scripts
 * on the landing/dashboard/auth routes and break hydration. To go app-wide,
 * wire a nonce-based CSP via middleware first; the status pages carry no
 * client components and their CSP is fixed by contracts/security.md §2.
 */
const SECURITY_HEADERS = [
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  { key: 'X-Frame-Options', value: 'DENY' },
  { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
];

const nextConfig: NextConfig = {
  async headers() {
    return [
      {
        // `:path*` matches zero or more segments, so this covers / too.
        source: '/:path*',
        headers: SECURITY_HEADERS,
      },
      {
        source: '/status/:path*',
        headers: [
          { key: 'Content-Security-Policy', value: STATUS_CSP },
          { key: 'Cache-Control', value: 's-maxage=30' },
        ],
      },
      {
        // More specific rule last so the JSON mirror's Cache-Control wins.
        source: '/status/:path*/api',
        headers: [
          { key: 'Cache-Control', value: 's-maxage=30, stale-while-revalidate=60' },
        ],
      },
    ];
  },
};

export default nextConfig;
