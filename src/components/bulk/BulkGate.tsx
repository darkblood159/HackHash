// src/components/bulk/BulkGate.tsx
//
// Server component around the two bulk pages: a signed-in account that may
// not bulk submit sees why, instead of a form that would be refused. Signed
// out falls through to the form's own sign-in prompt. The API routes enforce
// the same rule (submissionBatch.ts); this is only the friendly face of it.
import React from 'react';
import Link from 'next/link';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/lib/auth';
import { getTrustTier } from '@/lib/trust';
import { canBulkSubmit, BULK_SUBMIT_ROLE_MESSAGE } from '@/lib/bulkLimits';

export async function BulkGate({ children }: { children: React.ReactNode }) {
  const session = await getServerSession(authOptions);
  if (!session?.user || canBulkSubmit(getTrustTier(session.user.trustScore), session.user.role)) {
    return <>{children}</>;
  }
  return (
    <div className="p-6 rounded-lg border border-border bg-bg-surface space-y-3">
      <p className="text-sm text-text-primary">{BULK_SUBMIT_ROLE_MESSAGE}</p>
      <p className="text-sm">
        <Link href="/submit" className="text-phosphor hover:underline">Submit one hack</Link>
        <span className="text-text-muted"> or </span>
        <Link href="/about/trust" className="text-phosphor hover:underline">see how Veteran works</Link>
      </p>
    </div>
  );
}
