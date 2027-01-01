import type { NextConfig } from 'next';

/** CSP for public status pages (contracts/security.md §2). */
export const STATUS_CSP =
  "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; " +
  "img-src 'self' data:; frame-ancestors 'none'";

const nextConfig: NextConfig = {
  async headers() {
    return [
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
