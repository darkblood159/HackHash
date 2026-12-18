// src/lib/entrySeo.ts
//
// Loads just what generateMetadata needs for one entry. Never throws: a missing
// or unreadable entry simply means "nothing to say about it" (noindex).
import { prisma } from './prisma';
import { AUTHORS_SELECT } from './author';
import { entrySeo, type EntrySeo } from './seo';

export async function loadEntrySeo(id: string, siteUrl: string): Promise<EntrySeo | null> {
  try {
    const sub = await prisma.submission.findUnique({
      where: { id },
      select: {
        id: true,
        hackName: true,
        platform: true,
        description: true,
        status: true,
        deletedAt: true,
        author: true,
        approvedEntry: { select: { approvedAt: true } },
        baseRom: { select: { name: true } },
        authors: AUTHORS_SELECT,
      },
    });
    return sub ? entrySeo(sub, siteUrl) : null;
  } catch (err) {
    console.error('loadEntrySeo failed (page will be noindex):', err);
    return null;
  }
}
