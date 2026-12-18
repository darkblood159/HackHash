// src/app/api/submissions/[id]/comment/route.ts
import { NextRequest, NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
import { checkCommentRateLimit, checkNewAccountCommentRateLimit, checkPublicReadRateLimit, getClientIp, rateLimitedResponse } from '@/lib/rateLimit';
import { isProbationary, NEW_ACCOUNT_COMMENTS_PER_HOUR, COMMENTS_PER_HOUR } from '@/lib/newAccount';
import { evaluateComment, isRepeat, DUPLICATE_WINDOW_MS } from '@/lib/commentGuard';
import { z } from 'zod';
import { notify } from '@/lib/notifications';
import { commentOnSubmission } from '@/lib/notificationText';

const commentSchema = z.object({
  content: z.string().min(1).max(2000),
});

export async function POST(
  req: NextRequest,
  { params }: { params: { id: string } }
) {
  const session = await getServerSession(authOptions);
  if (!session?.user?.id) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  if (session.user.isBanned) {
    return NextResponse.json({ error: 'Your account has been banned' }, { status: 403 });
  }

  // How new is this account? (one small indexed read; also decides which limit applies)
  const author = await prisma.user.findUnique({ where: { id: session.user.id }, select: { createdAt: true, role: true } });
  const probation = isProbationary(author?.role ?? session.user.role, author?.createdAt);

  // Burst limit first (cheap), stricter for brand-new accounts.
  const rl = probation ? await checkNewAccountCommentRateLimit(session.user.id) : await checkCommentRateLimit(session.user.id);
  if (!rl.success) return rateLimitedResponse(rl);

  const submission = await prisma.submission.findUnique({ where: { id: params.id } });
  if (!submission) {
    return NextResponse.json({ error: 'Not found' }, { status: 404 });
  }

  const body = await req.json().catch(() => null);
  const parsed = commentSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: 'Invalid comment' }, { status: 422 });
  }

  // Spam rules (links) and the database-backed backstops, which keep working when the
  // in-memory limiter has been reset by a restart.
  const verdict = evaluateComment(parsed.data.content, { newAccount: probation });
  if (!verdict.ok) {
    return NextResponse.json({ error: verdict.message }, { status: 422 });
  }
  const now = Date.now();
  const recent = await prisma.comment.findMany({
    where: { userId: session.user.id, createdAt: { gt: new Date(now - 60 * 60 * 1000) } },
    orderBy: { createdAt: 'desc' },
    select: { content: true, createdAt: true },
    take: COMMENTS_PER_HOUR + 1,
  });
  const hourlyCap = probation ? NEW_ACCOUNT_COMMENTS_PER_HOUR : COMMENTS_PER_HOUR;
  if (recent.length >= hourlyCap) {
    return NextResponse.json(
      { error: 'You have posted a lot of comments recently. Please wait a while before posting more.' },
      { status: 429, headers: { 'Retry-After': '600' } }
    );
  }
  const lately = recent.filter((c) => now - c.createdAt.getTime() < DUPLICATE_WINDOW_MS).map((c) => c.content);
  if (isRepeat(parsed.data.content, lately)) {
    return NextResponse.json({ error: 'You already posted that comment.' }, { status: 409 });
  }

  const comment = await prisma.comment.create({
    data: {
      submissionId: params.id,
      userId: session.user.id,
      content: parsed.data.content,
    },
    include: {
      user: { select: { id: true, name: true, image: true, role: true } },
    },
  });

  // Tell the submission's owner (never the commenter themself; notify() skips that).
  await notify(submission.submittedById, commentOnSubmission({ id: submission.id, hackName: submission.hackName }, session.user.name), { actorId: session.user.id });

  return NextResponse.json(comment, { status: 201 });
}

export async function GET(
  _req: NextRequest,
  { params }: { params: { id: string } }
) {
  const rlRead = await checkPublicReadRateLimit(getClientIp(_req));
  if (!rlRead.success) return rateLimitedResponse(rlRead);

  const comments = await prisma.comment.findMany({
    where: { submissionId: params.id, isDeleted: false },
    include: { user: { select: { id: true, name: true, image: true, role: true } } },
    orderBy: { createdAt: 'asc' },
  });

  return NextResponse.json(comments);
}
