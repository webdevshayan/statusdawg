import type { MetadataRoute } from 'next';
import { absoluteUrl } from '@/lib/site';

/**
 * robots.txt (QA HIGH-SEO): index the marketing landing page and public
 * status pages; keep the app shell and JSON APIs out of search results.
 */
export default function robots(): MetadataRoute.Robots {
  return {
    rules: {
      userAgent: '*',
      allow: '/',
      disallow: ['/dashboard', '/api', '/login', '/register'],
    },
    sitemap: absoluteUrl('/sitemap.xml'),
  };
}
