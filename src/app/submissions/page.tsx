// src/app/submissions/page.tsx
import React from 'react';
import Link from 'next/link';
import { prisma } from '@/lib/prisma';
import type { Prisma } from '@prisma/client';
import { StatusBadge } from '@/components/ui/StatusBadge';
import { PlatformBadge } from '@/components/ui/PlatformBadge';
import { TagBadge } from '@/components/ui/TagBadge';
import { ScoreGauge } from '@/components/ui/ScoreGauge';
import { Avatar } from '@/components/ui/Avatar';
import { formatDistanceToNow } from 'date-fns';
import { SubmissionFilters } from '@/components/SubmissionFilters';
import { PlatformFilters } from '@/components/PlatformFilters';
import { TagFilters } from '@/components/TagFilters';
import { PatchFilters } from '@/components/PatchFilters';
import { FranchiseFilter } from '@/components/FranchiseFilter';
import { getFranchiseFilterOptions } from '@/lib/franchise';
import { AUTHORS_SELECT, flattenAuthors, submissionAuthorFilter } from '@/lib/author';
import { AuthorLinks } from '@/components/AuthorLinks';
import { PLATFORMS } from '@/types';
import { SubmissionsSearchBox } from '@/components/SubmissionsSearchBox';
import { buildSubmissionSearchWhere, parseSubmissionQuery } from '@/lib/submissionSearch';
import { SortSelect } from '@/components/SortSelect';
import { Pagination } from '@/components/Pagination';
import {
  DEFAULT_SUBMISSIONS_SORT,
  SUBMISSIONS_SORTS,
  SUBMISSIONS_SORT_LABELS,
  parseSubmissionsSort,
  submissionsOrderBy,
} from '@/lib/submissionsSort';
import { parsePageParam, totalPagesFor } from '@/lib/pagination';
import type { Metadata } from 'next';
import { ROBOTS_NOINDEX_FOLLOW } from '@/lib/seo';

const SORT_OPTIONS = SUBMISSIONS_SORTS.map((value) => ({ value, label: SUBMISSIONS_SORT_LABELS[value] }));

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Review queue', robots: ROBOTS_NOINDEX_FOLLOW };

const STATUSES = ['PENDING', 'COMMUNITY_VERIFIED', 'RECOMMENDED', 'APPROVED', 'REJECTED', 'DISPUTED'];

export default async function SubmissionsPage({
  searchParams,
}: {
  searchParams: { status?: string; platform?: string; tag?: string; baseRomId?: string; hasPatch?: string; franchise?: string; author?: string; q?: string; sort?: string; page?: string };
}) {
  const status = searchParams.status && STATUSES.includes(searchParams.status) ? searchParams.status : undefined;
  const platform = searchParams.platform && (PLATFORMS as readonly string[]).includes(searchParams.platform)
    ? searchParams.platform
    : undefined;
  const tag = searchParams.tag;
  // Same validate-against-a-known-set treatment as status/platform above —
  // anything other than exactly 'yes'/'no' falls back to "no filter"
  // rather than silently building a where clause around an unrecognized
  // value. Checks patchUploadedAt (the real "file is attached" flag, see
  // its own comment in prisma/schema.prisma), not patchType/patchSha1,
  // which can be set with no file ever uploaded.
  const hasPatch = searchParams.hasPatch === 'yes' || searchParams.hasPatch === 'no' ? searchParams.hasPatch : undefined;

  // Resolved (not just trusted-as-is) the same way status/platform above
  // are checked against a known-valid set before use — a stale/mistyped id
  // falls back to "no filter" rather than silently sending a where clause
  // that would just return zero rows with no explanation. Needs its own
  // lookup (not just a raw id passthrough) regardless, since the banner
  // below has to show a human-readable name, not the id itself.
  const baseRomFilter = searchParams.baseRomId
    ? await prisma.baseRom.findUnique({
        where: { id: searchParams.baseRomId },
        select: { id: true, name: true, platform: true, fileExtension: true },
      })
    : null;

  // Same stale-id-falls-back-to-no-filter treatment as baseRomFilter above.
  const franchiseFilter = searchParams.franchise
    ? await prisma.franchise.findUnique({ where: { id: searchParams.franchise }, select: { id: true, name: true } })
    : null;
  const franchiseOptions = await getFranchiseFilterOptions(prisma, 'submissions', franchiseFilter);
  // Exact (case-insensitive) author-name match — see the matching comment
  // in src/app/entries/page.tsx for why this isn't a "contains".
  const author = searchParams.author?.trim() || undefined;
  // Free-text filter (hack name / author / base ROM / hash) — see
  // src/lib/submissionSearch.ts. Combined with every other filter by AND.
  const q = parseSubmissionQuery(searchParams.q);
  // Unknown/garbled ?sort= values fall back to the default (the order this
  // page has always used), same validate-against-a-known-set treatment as
  // status/platform above.
  const sort = parseSubmissionsSort(searchParams.sort);
  const PAGE_SIZE = 50;

  // Explicitly typed (not left to inference) and shared by the count and the
  // list below, so the two can never disagree about what "matches". The
  // annotation also keeps contextual typing on the relation filters mixed in
  // here — see the lesson at the top of src/app/entries/page.tsx.
  const where: Prisma.SubmissionWhereInput = {
    deletedAt: null,
    ...(status ? { status: status as any } : {}),
    ...(platform ? { platform: platform as any } : {}),
    ...(tag ? { tags: { some: { tag: { slug: tag } } } } : {}),
    ...(baseRomFilter ? { baseRomId: baseRomFilter.id } : {}),
    ...(franchiseFilter ? { franchiseId: franchiseFilter.id } : {}),
    ...(author ? submissionAuthorFilter(author) : {}),
    ...(hasPatch === 'yes' ? { patchUploadedAt: { not: null } } : {}),
    ...(hasPatch === 'no' ? { patchUploadedAt: null } : {}),
    ...(q ? buildSubmissionSearchWhere(q) : {}),
  };

  // Count first so a ?page= past the end (a shared link, a list that shrank
  // since) is clamped to the last real page instead of showing an empty one.
  const total = await prisma.submission.count({ where });
  const totalPages = totalPagesFor(total, PAGE_SIZE);
  const page = Math.min(parsePageParam(searchParams.page), totalPages);

  const submissions = await prisma.submission.findMany({
    where,
    include: {
      submittedBy: { select: { id: true, name: true, image: true, username: true } },
      tags: { include: { tag: true } },
      franchise: { select: { id: true, name: true } },
      authors: AUTHORS_SELECT,
      _count: { select: { verifications: true, comments: true } },
    },
    orderBy: submissionsOrderBy(sort),
    skip: (page - 1) * PAGE_SIZE,
    take: PAGE_SIZE,
  });

  // Manually rebuilt (rather than reading useSearchParams, which needs a
  // client component) the same way entries/page.tsx's buildPageLink already
  // does — preserves every OTHER active filter, drops only baseRomId.
  const clearBaseRomParams = new URLSearchParams();
  if (status) clearBaseRomParams.set('status', status);
  if (platform) clearBaseRomParams.set('platform', platform);
  if (tag) clearBaseRomParams.set('tag', tag);
  if (hasPatch) clearBaseRomParams.set('hasPatch', hasPatch);
  if (franchiseFilter) clearBaseRomParams.set('franchise', franchiseFilter.id);
  if (author) clearBaseRomParams.set('author', author);
  if (q) clearBaseRomParams.set('q', q);
  if (sort !== DEFAULT_SUBMISSIONS_SORT) clearBaseRomParams.set('sort', sort);
  const clearBaseRomHref = `/submissions${clearBaseRomParams.toString() ? `?${clearBaseRomParams.toString()}` : ''}`;

  // Drops only the author filter, keeps every other active one — same
  // approach as clearBaseRomHref above.
  const clearAuthorParams = new URLSearchParams();
  if (status) clearAuthorParams.set('status', status);
  if (platform) clearAuthorParams.set('platform', platform);
  if (tag) clearAuthorParams.set('tag', tag);
  if (hasPatch) clearAuthorParams.set('hasPatch', hasPatch);
  if (baseRomFilter) clearAuthorParams.set('baseRomId', baseRomFilter.id);
  if (franchiseFilter) clearAuthorParams.set('franchise', franchiseFilter.id);
  if (q) clearAuthorParams.set('q', q);
  if (sort !== DEFAULT_SUBMISSIONS_SORT) clearAuthorParams.set('sort', sort);
  const clearAuthorHref = `/submissions${clearAuthorParams.toString() ? `?${clearAuthorParams.toString()}` : ''}`;

  // Link to page `p` with every active filter and the sort kept; page 1 is
  // left out of the URL (same as no ?page= at all).
  const pageHref = (p: number) => {
    const params = new URLSearchParams();
    if (status) params.set('status', status);
    if (platform) params.set('platform', platform);
    if (tag) params.set('tag', tag);
    if (hasPatch) params.set('hasPatch', hasPatch);
    if (baseRomFilter) params.set('baseRomId', baseRomFilter.id);
    if (franchiseFilter) params.set('franchise', franchiseFilter.id);
    if (author) params.set('author', author);
    if (q) params.set('q', q);
    if (sort !== DEFAULT_SUBMISSIONS_SORT) params.set('sort', sort);
    if (p > 1) params.set('page', String(p));
    const qs = params.toString();
    return `/submissions${qs ? `?${qs}` : ''}`;
  };

  return (
    <div className="max-w-6xl mx-auto px-4 sm:px-6 py-12">
      <div className="flex flex-col gap-4 mb-8">
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
          <div>
            <span className="text-phosphor text-xs font-mono uppercase tracking-widest">Review queue</span>
            <h1 className="font-display text-3xl font-bold mt-2">Submissions</h1>
          </div>
          <SubmissionFilters current={status} />
        </div>
        <SubmissionsSearchBox initialQuery={q} />
        <PlatformFilters current={platform} />
        <TagFilters current={tag} />
        <PatchFilters current={hasPatch} />
        <FranchiseFilter options={franchiseOptions} current={franchiseFilter?.id} />
        <SortSelect current={sort} options={SORT_OPTIONS} defaultValue={DEFAULT_SUBMISSIONS_SORT} />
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
        {baseRomFilter && (
          <div className="flex items-center gap-2 flex-wrap px-3 py-2 rounded-md border border-phosphor/30 bg-phosphor/5 text-xs">
            <span className="text-text-secondary">
              Showing hacks that use <span className="text-phosphor font-medium">{baseRomFilter.name}</span>
              {baseRomFilter.fileExtension && <span className="text-text-muted font-mono"> (.{baseRomFilter.fileExtension})</span>}
              {' '}as their base ROM
            </span>
            <PlatformBadge platform={baseRomFilter.platform} size="sm" />
            <Link href={clearBaseRomHref} className="ml-auto text-text-muted hover:text-phosphor underline shrink-0">
              Clear
            </Link>
          </div>
        )}
      </div>

      {submissions.length === 0 && (
        <div className="text-center py-20 border border-dashed border-border rounded-xl text-text-muted">
          {q ? <>No submissions match &ldquo;{q}&rdquo; with these filters.</> : 'No submissions match this filter.'}
        </div>
      )}

      {total > 0 && (
        <p className="text-xs text-text-muted mb-3">
          Showing {((page - 1) * PAGE_SIZE + 1).toLocaleString()}–{((page - 1) * PAGE_SIZE + submissions.length).toLocaleString()} of{' '}
          {total.toLocaleString()} submission{total === 1 ? '' : 's'}
        </p>
      )}

      <div className="space-y-2">
        {submissions.map((sub) => (
          <div
            key={sub.id}
            className="relative flex flex-col sm:flex-row sm:items-center gap-3 p-4 rounded-lg border border-border bg-bg-surface hover:border-phosphor/30 transition-colors group"
          >
            {/* Covers the whole card so clicking anywhere navigates to the
                submission — placed first so it sits BELOW the tag badges
                below in paint order, keeping them independently clickable.
                Previously the tag badges were literally nested inside this
                same link (invalid HTML — an <a> inside an <a>), which is why
                clicking a tag reliably did nothing except open the
                submission itself instead of filtering by that tag. */}
            <Link href={`/submissions/${sub.id}`} className="absolute inset-0" aria-label={sub.hackName} />

            <Avatar src={sub.submittedBy.image} name={sub.submittedBy.name} size={36} />

            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2 flex-wrap">
                <h3 className="font-medium text-text-primary group-hover:text-phosphor transition-colors truncate">
                  {sub.hackName}
                </h3>
                <span className="text-text-muted text-sm">v{sub.version}</span>
                <PlatformBadge platform={sub.platform} size="sm" />
                {sub.franchise && (
                  // `relative` lifts this above the card's full-cover link so it's
                  // independently clickable, same as the tag badges below.
                  <Link
                    href={`/submissions?franchise=${sub.franchise.id}`}
                    className="relative text-[10px] px-1.5 py-0.5 rounded border border-border text-text-secondary hover:text-phosphor hover:border-phosphor/40 transition-colors"
                  >
                    {sub.franchise.name}
                  </Link>
                )}
              </div>
              <p className="text-xs text-text-muted mt-0.5">
                {sub.author && (
                  <>
                    by{' '}
                    <AuthorLinks
                      authors={flattenAuthors(sub.authors)}
                      fallback={sub.author}
                      basePath="/submissions"
                      linkClassName="relative hover:text-phosphor hover:underline"
                    />{' '}
                    ·{' '}
                  </>
                )}submitted {formatDistanceToNow(new Date(sub.createdAt), { addSuffix: true })} ·{' '}
                {sub._count.verifications} verification{sub._count.verifications !== 1 ? 's' : ''}
              </p>
              {sub.tags.length > 0 && (
                <div className="relative flex gap-1 mt-1.5 flex-wrap">
                  {sub.tags.map(({ tag: t }) => (
                    <TagBadge
                      key={t.id}
                      name={t.name}
                      slug={t.slug}
                      href={`/submissions?${platform ? `platform=${platform}&` : ''}tag=${t.slug}`}
                      active={tag === t.slug}
                      description={t.description}
                    />
                  ))}
                </div>
              )}
            </div>

            <div className="relative flex items-center gap-4 shrink-0">
              {sub.patchUploadedAt && (
                <span
                  className="text-[10px] uppercase tracking-wider px-1.5 py-0.5 rounded bg-phosphor/10 text-phosphor"
                  title="A patch file has been uploaded for this submission"
                >
                  Patch
                </span>
              )}
              <ScoreGauge score={sub.verificationScore} />
              <StatusBadge status={sub.status} />
            </div>
          </div>
        ))}
      </div>

      <Pagination page={page} totalPages={totalPages} hrefFor={pageHref} />
    </div>
  );
}
