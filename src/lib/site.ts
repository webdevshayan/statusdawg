/**
 * Canonical site origin (QA HIGH-SEO). Single source of truth for
 * metadataBase, canonical URLs, Open Graph URLs, robots.txt and sitemap.xml.
 * Configurable via NEXT_PUBLIC_SITE_URL (see .env.example); falls back to
 * the production deployment URL. Trailing slashes are normalized so
 * `absoluteUrl('/x')` is always well-formed.
 */
export const DEFAULT_SITE_URL = 'https://statusdawg.vercel.app';

/** Canonical site origin without a trailing slash. Never throws. */
export function siteUrl(): string {
  const raw = process.env.NEXT_PUBLIC_SITE_URL?.trim();
  const base = raw !== undefined && raw !== '' ? raw : DEFAULT_SITE_URL;
  return base.replace(/\/+$/, '');
}

/** Join a site-root-relative path onto the canonical origin. */
export function absoluteUrl(path: string): string {
  return `${siteUrl()}${path.startsWith('/') ? path : `/${path}`}`;
}
