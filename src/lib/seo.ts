// src/lib/seo.ts
//
// The rules for what search engines may index and what they are told about it.
// Zero imports so pages, sitemap, robots and tests share one definition.
//
// PRINCIPLE: only finished, public, approved things are indexable. Anything a
// stranger can create (a pending submission, a profile, search results, a
// filtered list) is NOT: otherwise spammers could get pages of their choosing
// into search results just by submitting them, which is exactly what they try.

/** Statuses that mean "approved and live". PENDING, REJECTED and DISPUTED are never indexed. */
export const INDEXABLE_STATUSES = ['APPROVED', 'COMMUNITY_VERIFIED', 'RECOMMENDED'] as const;

export function isPubliclyIndexable(s: {
  status: string;
  deletedAt?: Date | string | null;
  hasApprovedEntry: boolean;
}): boolean {
  if (s.deletedAt) return false;
  if (!s.hasApprovedEntry) return false;
  return (INDEXABLE_STATUSES as readonly string[]).includes(s.status);
}

/** Robots meta values for Next's `metadata.robots`. */
export const ROBOTS_INDEX = { index: true, follow: true } as const;
export const ROBOTS_NOINDEX = { index: false, follow: false } as const;
/** For list pages that should not be listed but whose links are fine to follow. */
export const ROBOTS_NOINDEX_FOLLOW = { index: false, follow: true } as const;

/** Paths robots.txt asks crawlers to stay out of (the pages also say noindex themselves). */
export const ROBOTS_DISALLOW = [
  '/api/',
  '/admin',
  '/auth/',
  '/account',
  '/notifications',
  '/submit',
  '/search',
  '/profile/',
  '/entries?', // any filtered / sorted / searched / paged view: endless variations of the same list
  '/submissions?',
  '/submissions$', // the review queue list (individual entries, /submissions/<id>, stay crawlable)
] as const;

/** The pages every visitor can see and search engines should know about. */
export const STATIC_SITEMAP_PATHS = ['/', '/entries', '/about', '/about/trust'] as const;

type SP = Record<string, string | string[] | undefined>;

/** The plain /entries list (optionally with a page number) is indexable; any filter, search or sort is not. */
export function entriesQueryIsIndexable(searchParams: SP): boolean {
  for (const [key, value] of Object.entries(searchParams)) {
    if (value === undefined) continue;
    if (key !== 'page') return false;
    if (typeof value !== 'string' || !/^\d{1,6}$/.test(value)) return false;
  }
  return true;
}

/** Cut at a word boundary with an ellipsis; never longer than `max`. */
export function truncateText(text: string, max: number): string {
  const t = text.replace(/\s+/g, ' ').trim();
  if (t.length <= max) return t;
  const cut = t.slice(0, max - 1);
  const space = cut.lastIndexOf(' ');
  return (space > max * 0.6 ? cut.slice(0, space) : cut).replace(/[\s.,;:!-]+$/, '') + '…';
}

export function buildEntryDescription(e: {
  hackName: string;
  platform: string;
  description?: string | null;
  baseRomName?: string | null;
  authors?: string[];
}): string {
  const by = e.authors && e.authors.length > 0 ? ` by ${e.authors.slice(0, 3).join(', ')}` : '';
  const based = e.baseRomName ? `, based on ${e.baseRomName}` : '';
  const lead = `${e.hackName} is a ${e.platform} ROM hack${by}${based}.`;
  const detail = e.description ? ` ${e.description}` : ' File hashes, patch details and community verification on HackHash.';
  return truncateText(lead + detail, 160);
}

/**
 * JSON for a <script type="application/ld+json"> tag. JSON.stringify alone is
 * NOT safe there: a hack named `</script><script>alert(1)</script>` would end
 * the tag early. The characters that matter are escaped as \uXXXX, which is
 * identical JSON to a parser but inert to the HTML parser.
 */
export function jsonLdScript(data: unknown): string {
  return JSON.stringify(data)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}

// ---------------------------------------------------------------------------
// One entry's search-engine details
// ---------------------------------------------------------------------------

export interface EntrySeoInput {
  id: string;
  hackName: string;
  platform: string;
  description?: string | null;
  status: string;
  deletedAt?: Date | string | null;
  approvedEntry?: { approvedAt?: Date | string | null } | null;
  baseRom?: { name: string } | null;
  authors?: Array<{ author: { name: string } }> | null;
  /** legacy free-text credit; only used when there are no linked authors */
  author?: string | null;
}

export interface EntrySeo {
  indexable: boolean;
  title: string;
  description: string;
  path: string;
  authorNames: string[];
  jsonLd: Record<string, unknown> | null;
}

export function entrySeo(sub: EntrySeoInput, siteUrl: string): EntrySeo {
  const authorNames = (sub.authors ?? []).map((a) => a.author.name).filter(Boolean);
  if (authorNames.length === 0 && sub.author) authorNames.push(sub.author);
  const indexable = isPubliclyIndexable({ status: sub.status, deletedAt: sub.deletedAt, hasApprovedEntry: !!sub.approvedEntry });
  const path = `/submissions/${encodeURIComponent(sub.id)}`;
  const description = buildEntryDescription({
    hackName: sub.hackName,
    platform: sub.platform,
    description: sub.description,
    baseRomName: sub.baseRom?.name,
    authors: authorNames,
  });
  const jsonLd = indexable
    ? {
        '@context': 'https://schema.org',
        '@type': 'CreativeWork',
        name: sub.hackName,
        url: `${siteUrl}${path}`,
        description,
        ...(authorNames.length > 0 ? { author: authorNames.map((name) => ({ '@type': 'Person', name })) } : {}),
        ...(sub.baseRom ? { isBasedOn: { '@type': 'CreativeWork', name: sub.baseRom.name } } : {}),
        ...(sub.approvedEntry?.approvedAt ? { datePublished: new Date(sub.approvedEntry.approvedAt).toISOString() } : {}),
      }
    : null;
  return { indexable, title: `${sub.hackName} (${sub.platform})`, description, path, authorNames, jsonLd };
}
