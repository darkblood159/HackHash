// src/app/sitemap.ts → /sitemap.xml
//
// The public information pages plus every APPROVED, live entry. Pending,
// rejected, disputed and deleted submissions are never listed (same rule as
// the page-level noindex: src/lib/seo.ts), so a spammer cannot get a page into
// search results just by submitting it.
//
// A sitemap file may hold at most 50,000 URLs; this lists up to MAX_ENTRIES
// entries. If the catalog ever outgrows that, switch to generateSitemaps()
// (several files) instead of raising this number.
//
// lastModified is the APPROVAL date, not the row's updatedAt: updatedAt moves on
// every vote, which would make every entry look freshly changed all the time
// and teach crawlers to ignore the field.
import type { MetadataRoute } from 'next';
import { prisma } from '@/lib/prisma';
import { absoluteUrl, getSiteUrl } from '@/lib/siteUrl';
import { INDEXABLE_STATUSES, STATIC_SITEMAP_PATHS } from '@/lib/seo';

export const dynamic = 'force-dynamic';

const MAX_ENTRIES = 49_000;

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const base = getSiteUrl();

  const pages: MetadataRoute.Sitemap = STATIC_SITEMAP_PATHS.map((p) => ({
    url: absoluteUrl(p, base),
    changeFrequency: p === '/' || p === '/entries' ? 'daily' : 'monthly',
    priority: p === '/' ? 1 : p === '/entries' ? 0.9 : 0.3,
  }));

  let entries: MetadataRoute.Sitemap = [];
  try {
    const rows = await prisma.submission.findMany({
      where: { deletedAt: null, status: { in: [...INDEXABLE_STATUSES] }, approvedEntry: { isNot: null } },
      select: { id: true, approvedEntry: { select: { approvedAt: true } } },
      orderBy: [{ id: 'asc' }],
      take: MAX_ENTRIES,
    });
    entries = rows.map((r) => ({
      url: absoluteUrl(`/submissions/${encodeURIComponent(r.id)}`, base),
      lastModified: r.approvedEntry?.approvedAt ?? undefined,
      changeFrequency: 'weekly' as const,
      priority: 0.7,
    }));
  } catch (err) {
    // A database problem must not turn the sitemap into a 500 for crawlers: serve the static pages.
    console.error('sitemap: could not list entries (serving static pages only):', err);
  }
  return [...pages, ...entries];
}
