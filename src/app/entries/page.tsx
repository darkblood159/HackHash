// src/app/entries/page.tsx
import React from 'react';
import Link from 'next/link';
import { prisma } from '@/lib/prisma';
import type { Prisma } from '@prisma/client';
import { Download } from 'lucide-react';
import { PlatformBadge } from '@/components/ui/PlatformBadge';
import { TagBadge } from '@/components/ui/TagBadge';
import { PlatformFilters } from '@/components/PlatformFilters';
import { PatchFilters } from '@/components/PatchFilters';
import { EntriesSearchBox } from '@/components/EntriesSearchBox';
import { EntriesSortSelect } from '@/components/EntriesSortSelect';
import { DEFAULT_ENTRIES_SORT, compareGroups, parseEntriesSort, summarizeMembers } from '@/lib/entriesSort';
import { FranchiseFilter } from '@/components/FranchiseFilter';
import { getFranchiseFilterOptions } from '@/lib/franchise';
import { AUTHORS_SELECT, flattenAuthors, submissionAuthorFilter } from '@/lib/author';
import { AuthorLinks } from '@/components/AuthorLinks';
import { PLATFORMS } from '@/types';
import type { Metadata } from 'next';
import { entriesQueryIsIndexable, ROBOTS_INDEX, ROBOTS_NOINDEX_FOLLOW } from '@/lib/seo';
// Note: TagFilters is intentionally NOT on this page. Most entries come from
// DAT imports which don't assign tags to submissions — filtering the entries
// table by tag would almost always return nothing. Tag badges in the table
// link to /submissions?status=APPROVED&tag=... instead, which is where the
// tagged submissions actually live.

export const dynamic = 'force-dynamic';

export async function generateMetadata({ searchParams }: { searchParams: Record<string, string | string[] | undefined> }): Promise<Metadata> {
  const plain = entriesQueryIsIndexable(searchParams);
  const page = typeof searchParams.page === 'string' && /^\d{1,6}$/.test(searchParams.page) ? parseInt(searchParams.page, 10) : 1;
  return {
    title: 'Browse ROM hacks',
    description: 'Every approved ROM hack, translation and homebrew entry in the community database, with file hashes and patch details.',
    // Filtered, searched or sorted views are endless variations of this same list: keep them out of search results.
    robots: plain ? ROBOTS_INDEX : ROBOTS_NOINDEX_FOLLOW,
    alternates: { canonical: page > 1 ? `/entries?page=${page}` : '/entries' },
  };
}

function formatBytes(bytes: number): string {
  if (bytes === 0) return '0 B';
  const k = 1024;
  const sizes = ['B', 'KB', 'MB', 'GB'];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  return `${parseFloat((bytes / Math.pow(k, i)).toFixed(2))} ${sizes[i]}`;
}

export default async function EntriesPage({ searchParams }: { searchParams: { q?: string; page?: string; platform?: string; hasPatch?: string; franchise?: string; author?: string; sort?: string } }) {
  const q = searchParams.q?.trim();
  // Unknown/garbled ?sort= values fall back to the default (name A-Z), the
  // same validate-against-a-known-set treatment platform and hasPatch get.
  const sort = parseEntriesSort(searchParams.sort);
  const page = Math.max(1, parseInt(searchParams.page ?? '1'));
  const platform = searchParams.platform && (PLATFORMS as readonly string[]).includes(searchParams.platform)
    ? searchParams.platform
    : undefined;
  // Same validate-against-a-known-set treatment PLATFORMS above gets —
  // anything other than exactly 'yes'/'no' is treated as "no filter".
  // Reads Submission.patchUploadedAt (the real "file is attached" flag,
  // see its own comment in prisma/schema.prisma), not patchType/patchSha1,
  // which can be set on a submission that only links out to an
  // externally-hosted patch with nothing actually stored here.
  const hasPatch = searchParams.hasPatch === 'yes' || searchParams.hasPatch === 'no' ? searchParams.hasPatch : undefined;
  // Franchise filter — resolved by id against the real table, same
  // stale-id-falls-back-to-no-filter treatment /submissions gives baseRomId
  // (a franchise that was merged or removed since a link was shared just
  // stops filtering instead of returning a mysteriously empty page).
  const franchiseFilter = searchParams.franchise
    ? await prisma.franchise.findUnique({ where: { id: searchParams.franchise }, select: { id: true, name: true } })
    : null;
  const franchiseOptions = await getFranchiseFilterOptions(prisma, 'entries', franchiseFilter);
  // Author filter — an EXACT (case-insensitive) match on the author name,
  // not a "contains": this param is reached by clicking an author's name,
  // where the intent is "this person's hacks", and a substring match would
  // sweep in unrelated names that merely contain it. Typing a partial name
  // to look someone up is what /search's Author mode is for.
  const author = searchParams.author?.trim() || undefined;
  const perPage = 30;

  // Explicitly typed rather than left for TypeScript to infer: this array
  // mixes plain scalar filters (machineName/sha1/md5/crc32) with one element
  // that reaches through a relation (submission.alternateFormats.some).
  // Without a target type, TypeScript infers each element's type from its
  // own literal shape and unions them — which does NOT structurally match
  // Prisma's real generated ApprovedEntryWhereInput, because relation
  // filters use an internal `Without<A,B> & B | Without<B,A> & A`-style
  // exclusive-union trick that only resolves correctly when each object
  // literal is checked directly AGAINST that type as it's written
  // (contextual typing), not inferred first and compared after. Annotated
  // directly on this array — not just on the outer `where` below — so
  // contextual typing applies immediately at the array literal itself,
  // rather than depending on it correctly flowing down through a nested
  // conditional spread (`...(q ? { OR: [...] } : {})`), which is a more
  // indirect path for TypeScript to resolve the same way. This compiled
  // fine against this session's own loose verification stub (which types
  // every Prisma call as accepting `any`, see CLAUDE_HANDOFF.txt) but
  // failed a real `npm run build` against the actual generated client —
  // see the handoff's own lessons for why that gap exists and what it
  // means for future work touching a `where`/`data` object with a relation
  // filter inside an OR/AND array specifically.
  const searchConditions: Prisma.ApprovedEntryWhereInput[] = q
    ? [
        { machineName: { contains: q, mode: 'insensitive' as const } },
        { sha1: { contains: q.toLowerCase(), mode: 'insensitive' as const } },
        { md5: { contains: q.toLowerCase(), mode: 'insensitive' as const } },
        { crc32: { contains: q.toLowerCase(), mode: 'insensitive' as const } },
        // Also match an approved alternate format's own hash (e.g. a CHD or
        // RVZ someone actually has) — a flat DAT-style search that only
        // ever matched the ORIGINAL file's hash would silently fail for
        // anyone whose copy is a registered, verified alternate format
        // instead. See the AlternateFormat model's own comment in
        // prisma/schema.prisma.
        {
          submission: {
            alternateFormats: {
              some: {
                status: 'APPROVED',
                OR: [
                  { sha1: { contains: q.toLowerCase(), mode: 'insensitive' as const } },
                  { md5: { contains: q.toLowerCase(), mode: 'insensitive' as const } },
                  { crc32: { contains: q.toLowerCase(), mode: 'insensitive' as const } },
                ],
              },
            },
          },
        },
      ]
    : [];

  const where: Prisma.ApprovedEntryWhereInput = {
    submission: {
      deletedAt: null,
      ...(hasPatch === 'yes' ? { patchUploadedAt: { not: null } } : {}),
      ...(hasPatch === 'no' ? { patchUploadedAt: null } : {}),
      ...(franchiseFilter ? { franchiseId: franchiseFilter.id } : {}),
      ...(author ? submissionAuthorFilter(author) : {}),
    },
    ...(searchConditions.length ? { OR: searchConditions } : {}),
    ...(platform ? { platform: platform as any } : {}),
  };

  // Fetched unpaginated (but with a lean select) since grouping into
  // families has to happen before pagination can be applied — pagination
  // now needs to walk "distinct families", not raw rows. Fine at this
  // project's scale (see src/lib/hackFamily.ts's findDuplicateFamilyCandidates
  // for the same reasoning); would want a smarter query if this table ever
  // reaches tens of thousands of approved entries.
  const allMatching = await prisma.approvedEntry.findMany({
    where,
    select: {
      id: true,
      submissionId: true,
      machineName: true,
      platform: true,
      sha1: true,
      md5: true,
      crc32: true,
      fileSize: true,
      approvedAt: true,
      submission: {
        select: {
          // updatedAt feeds the "Recently updated" sort only (src/lib/entriesSort.ts).
          updatedAt: true,
          hackName: true,
          author: true,
          authors: AUTHORS_SELECT,
          releaseYear: true,
          releaseDate: true,
          hackFamilyId: true,
          hackFamily: { select: { name: true } },
          tags: { select: { tag: true } },
          patchUploadedAt: true,
          alternateFormats: { where: { status: 'APPROVED' }, select: { id: true, format: true } },
        },
      },
    },
    orderBy: { machineName: 'asc' },
  });

  type EntryRow = (typeof allMatching)[number];

  // A hash-lookup query should surface the SPECIFIC version that was
  // searched for as the representative, not just whichever version happens
  // to be newest — searching by hash is about finding one exact file.
  const isHashQuery = !!q && /^[0-9a-f]{6,40}$/i.test(q);
  function pickRepresentative(members: EntryRow[]): EntryRow {
    if (isHashQuery && q) {
      const qLower = q.toLowerCase();
      const hashMatch = members.find((m) => m.sha1.includes(qLower) || m.md5.includes(qLower) || m.crc32.includes(qLower));
      if (hashMatch) return hashMatch;
    }
    return [...members].sort((a, b) => new Date(b.approvedAt).getTime() - new Date(a.approvedAt).getTime())[0];
  }

  const byFamily = new Map<string, EntryRow[]>();
  for (const e of allMatching) {
    // Entries not yet grouped into a family (shouldn't happen once the
    // backfill's been run, but fall back to a "family of one" keyed on the
    // entry's own id so nothing silently disappears from the list).
    const key = e.submission.hackFamilyId ?? `single:${e.id}`;
    const list = byFamily.get(key) ?? [];
    list.push(e);
    byFamily.set(key, list);
  }

  const grouped = Array.from(byFamily.values()).map((members) => {
    const representative = pickRepresentative(members);
    return {
      representative,
      versionCount: members.length,
      displayName: representative.submission.hackFamily?.name ?? representative.submission.hackName,
      // The date-based sorts look at the WHOLE family (its newest version),
      // not just whichever version is shown as the representative.
      ...summarizeMembers(
        members.map((m) => ({
          approvedAt: m.approvedAt,
          updatedAt: m.submission.updatedAt,
          releaseDate: m.submission.releaseDate,
          releaseYear: m.submission.releaseYear,
        })),
      ),
    };
  });
  // 'name' (the default) is the exact comparator this line used before the
  // sort options existed; every other option falls back to it on ties.
  grouped.sort((a, b) => compareGroups(sort, a, b));

  const total = grouped.length;
  const totalPages = Math.ceil(total / perPage);
  const entries = grouped.slice((page - 1) * perPage, page * perPage);

  const buildPageLink = (p: number) => {
    const params = new URLSearchParams();
    if (q) params.set('q', q);
    if (platform) params.set('platform', platform);
    if (hasPatch) params.set('hasPatch', hasPatch);
    if (franchiseFilter) params.set('franchise', franchiseFilter.id);
    if (author) params.set('author', author);
    if (sort !== DEFAULT_ENTRIES_SORT) params.set('sort', sort);
    params.set('page', String(p));
    return `/entries?${params.toString()}`;
  };

  // Same idea as /submissions' clearBaseRomHref: drop only the author
  // filter, keep every other active one.
  const clearAuthorParams = new URLSearchParams();
  if (q) clearAuthorParams.set('q', q);
  if (platform) clearAuthorParams.set('platform', platform);
  if (hasPatch) clearAuthorParams.set('hasPatch', hasPatch);
  if (franchiseFilter) clearAuthorParams.set('franchise', franchiseFilter.id);
  if (sort !== DEFAULT_ENTRIES_SORT) clearAuthorParams.set('sort', sort);
  const clearAuthorHref = `/entries${clearAuthorParams.toString() ? `?${clearAuthorParams.toString()}` : ''}`;

  return (
    <div className="max-w-6xl mx-auto px-4 sm:px-6 py-12">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 mb-6">
        <div>
          <span className="text-phosphor text-xs font-mono uppercase tracking-widest">Master DAT</span>
          <h1 className="font-display text-3xl font-bold mt-2">Database</h1>
          <p className="text-text-secondary text-sm mt-1">
            {total.toLocaleString()} hack{total === 1 ? '' : 's'}
            {allMatching.length !== total && <> — {allMatching.length.toLocaleString()} approved versions total</>}
          </p>
        </div>
        <Link
          href="/entries/export"
          className="inline-flex items-center gap-2 px-4 py-2 rounded-md border border-border text-text-primary text-sm hover:border-phosphor/50 hover:text-phosphor transition-colors shrink-0"
        >
          <Download size={14} /> Export DAT
        </Link>
      </div>

      <div className="mb-6 flex flex-col gap-3">
        <PlatformFilters current={platform} />
        <PatchFilters current={hasPatch} />
        <FranchiseFilter options={franchiseOptions} current={franchiseFilter?.id} />
        <EntriesSortSelect current={sort} />
        {author && (
          <div className="flex items-center gap-2 flex-wrap px-3 py-2 rounded-md border border-phosphor/30 bg-phosphor/5 text-xs">
            <span className="text-text-secondary">
              Showing hacks by <span className="text-phosphor font-medium">{author}</span>
            </span>
            <Link href={clearAuthorHref} className="ml-auto text-text-muted hover:text-phosphor underline shrink-0">
              Clear
            </Link>
          </div>
        )}
      </div>

      <EntriesSearchBox initialQuery={q} platform={platform} sort={sort} />

      {entries.length === 0 && (
        <div className="text-center py-20 border border-dashed border-border rounded-xl text-text-muted">
          {q ? `No entries match "${q}".` : 'No approved entries yet.'}
        </div>
      )}

      <div className="rounded-lg border border-border overflow-hidden">
        <table className="w-full text-sm">
          <thead className="bg-bg-elevated text-text-muted text-xs uppercase tracking-wider">
            <tr>
              <th className="text-left px-4 py-3 font-medium">Name</th>
              <th className="text-left px-4 py-3 font-medium">Platform</th>
              <th className="text-left px-4 py-3 font-medium hidden sm:table-cell">Author</th>
              <th className="text-left px-4 py-3 font-medium hidden lg:table-cell">Tags</th>
              <th className="text-left px-4 py-3 font-medium hidden md:table-cell">Size</th>
              <th className="text-left px-4 py-3 font-medium font-mono">SHA1</th>
            </tr>
          </thead>
          <tbody>
            {entries.map(({ representative: entry, versionCount, displayName }) => (
              <tr key={entry.id} className="border-t border-border-subtle hover:bg-bg-elevated transition-colors">
                <td className="px-4 py-3">
                  <Link href={`/submissions/${entry.submissionId}`} className="text-text-primary hover:text-phosphor font-medium">
                    {displayName}
                  </Link>
                  {versionCount > 1 && (
                    <span className="ml-2 text-[10px] text-text-muted uppercase tracking-wider px-1.5 py-0.5 rounded bg-bg-elevated align-middle">
                      {versionCount} versions
                    </span>
                  )}
                  {entry.submission.alternateFormats.length > 0 && (
                    <span className="ml-2 inline-flex gap-1 align-middle" title="Also verified in these formats">
                      {entry.submission.alternateFormats.map((af) => (
                        <span key={af.id} className="text-[10px] uppercase tracking-wider px-1.5 py-0.5 rounded bg-phosphor/10 text-phosphor">
                          {af.format}
                        </span>
                      ))}
                    </span>
                  )}
                  {entry.submission.patchUploadedAt && (
                    <span
                      className="ml-2 align-middle text-[10px] uppercase tracking-wider px-1.5 py-0.5 rounded bg-phosphor/10 text-phosphor"
                      title="A patch file has been uploaded for this version"
                    >
                      Patch
                    </span>
                  )}
                </td>
                <td className="px-4 py-3"><PlatformBadge platform={entry.platform} size="sm" /></td>
                <td className="px-4 py-3 text-text-muted hidden sm:table-cell">{entry.submission.author ? (
                    <AuthorLinks
                      authors={flattenAuthors(entry.submission.authors)}
                      fallback={entry.submission.author}
                      basePath="/entries"
                      linkClassName="hover:text-phosphor hover:underline"
                    />
                  ) : '—'}</td>
                <td className="px-4 py-3 hidden lg:table-cell">
                  <div className="flex gap-1 flex-wrap">
                    {entry.submission.tags.slice(0, 3).map(({ tag: t }) => (
                      <TagBadge key={t.id} name={t.name} slug={t.slug} href={`/submissions?status=APPROVED&tag=${t.slug}`} description={t.description} />
                    ))}
                  </div>
                </td>
                <td className="px-4 py-3 text-text-muted hidden md:table-cell font-numeric">{formatBytes(Number(entry.fileSize))}</td>
                <td className="px-4 py-3 font-mono text-xs text-text-muted">{entry.sha1.slice(0, 16)}…</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {totalPages > 1 && (
        <div className="flex justify-center gap-2 mt-8">
          {Array.from({ length: totalPages }, (_, i) => i + 1).slice(0, 10).map((p) => (
            <Link
              key={p}
              href={buildPageLink(p)}
              className={`w-8 h-8 flex items-center justify-center rounded-md text-xs font-mono ${
                p === page ? 'bg-phosphor text-bg-base' : 'text-text-muted hover:bg-bg-elevated'
              }`}
            >
              {p}
            </Link>
          ))}
        </div>
      )}
    </div>
  );
}
