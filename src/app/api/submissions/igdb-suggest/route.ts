// src/app/api/submissions/igdb-suggest/route.ts
//
// A GUESS at a submission's IGDB link, for the submitter to confirm. Writes
// nothing. Two sources, in order, both Hasheous's public hash lookup (no key):
//   'file' — Hasheous already knows this exact hacked ROM;
//   'base' — the unpatched base ROM, i.e. the ORIGINAL GAME's IGDB page.
// The client applies it only after the person presses Verify.
import { NextRequest, NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
import { lookupByHashesDetailed, extractMappings, getHasheousGameUrl } from '@/lib/hasheous';
import { checkSearchRateLimit, rateLimitedResponse } from '@/lib/rateLimit';

export const dynamic = 'force-dynamic';

interface Match { igdbId: string; igdbSlug: string | null; gameName: string | null; hasheousUrl: string | null }

// A queue of hacks on one base ROM asks the same question many times.
// Errors are never cached: an outage says nothing about the hash.
const cache = new Map<string, { at: number; match: Match | null }>();
const TTL_MS = 60 * 60 * 1000;

async function lookup(h: { sha1: string; md5: string; crc32: string }): Promise<{ match: Match | null; failed: boolean }> {
  const key = `${h.sha1}:${h.md5}:${h.crc32}`;
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < TTL_MS) return { match: hit.match, failed: false };

  const outcome = await lookupByHashesDetailed(h, undefined, 0);
  if (outcome.status === 'error') return { match: null, failed: true };

  let match: Match | null = null;
  if (outcome.status === 'found') {
    const m = extractMappings(outcome.result);
    if (m.igdbId && /^\d+$/.test(m.igdbId)) {
      match = {
        igdbId: m.igdbId,
        igdbSlug: m.igdbSlug && /^[a-z0-9-]+$/.test(m.igdbSlug) ? m.igdbSlug : null,
        gameName: outcome.result.name ?? null,
        hasheousUrl: outcome.result.id != null ? getHasheousGameUrl(String(outcome.result.id)) : null,
      };
    }
  }
  if (cache.size >= 500) cache.delete(cache.keys().next().value as string);
  cache.set(key, { at: Date.now(), match });
  return { match, failed: false };
}

export async function GET(req: NextRequest) {
  const session = await getServerSession(authOptions);
  if (!session?.user?.id) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  if (session.user.isBanned) return NextResponse.json({ error: 'Your account has been banned' }, { status: 403 });
  const limit = await checkSearchRateLimit(`igdb:${session.user.id}`);
  if (!limit.success) return rateLimitedResponse(limit);

  const q = new URL(req.url).searchParams;
  const sha1 = (q.get('sha1') ?? '').toLowerCase();
  const md5 = (q.get('md5') ?? '').toLowerCase();
  const crc32 = (q.get('crc32') ?? '').toLowerCase();
  const baseRomId = q.get('baseRomId');

  let failed = false;
  if (/^[0-9a-f]{40}$/.test(sha1) && /^[0-9a-f]{32}$/.test(md5) && /^[0-9a-f]{8}$/.test(crc32)) {
    const own = await lookup({ sha1, md5, crc32 });
    failed ||= own.failed;
    if (own.match) return NextResponse.json({ suggestion: { ...own.match, source: 'file' } });
  }
  if (baseRomId && baseRomId.length <= 64) {
    const base = await prisma.baseRom.findUnique({
      where: { id: baseRomId },
      select: { sha1: true, md5: true, crc32: true },
    });
    if (base) {
      const res = await lookup({ sha1: base.sha1.toLowerCase(), md5: base.md5.toLowerCase(), crc32: base.crc32.toLowerCase() });
      failed ||= res.failed;
      if (res.match) return NextResponse.json({ suggestion: { ...res.match, source: 'base' } });
    }
  }
  return NextResponse.json({ suggestion: null, ...(failed ? { unavailable: true } : {}) });
}
