import type { MetadataRoute } from 'next';
import { SITE_URL } from '@/lib/site';

/**
 * Nothing here is hidden, so this file exists for one line: where the sitemap
 * is. A crawler asks for /robots.txt before anything else, and without it the
 * first thing this site did was return a 404.
 */
export default function robots(): MetadataRoute.Robots {
  return {
    rules: { userAgent: '*', allow: '/' },
    sitemap: `${SITE_URL}/sitemap.xml`,
  };
}
