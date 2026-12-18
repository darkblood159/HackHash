// src/app/robots.ts → /robots.txt
//
// Built at request time from the site address (NEXTAUTH_URL). The public pages
// are open; private areas and endless filter/search/profile variations are
// disallowed (and also say noindex themselves: robots.txt alone does not stop a
// linked page being listed).
//
// Ordinary crawlers are welcome. Blocking specific AI-training crawlers is a
// policy choice for the operator; it would be added here as extra rules
// (see the handoff, section 33).
import type { MetadataRoute } from 'next';
import { getSiteUrl } from '@/lib/siteUrl';
import { ROBOTS_DISALLOW } from '@/lib/seo';

export const dynamic = 'force-dynamic';

export default async function robots(): Promise<MetadataRoute.Robots> {
  const base = getSiteUrl();
  return {
    rules: [{ userAgent: '*', allow: '/', disallow: [...ROBOTS_DISALLOW] }],
    sitemap: `${base}/sitemap.xml`,
    host: base,
  };
}
