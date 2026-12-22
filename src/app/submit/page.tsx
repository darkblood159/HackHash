// src/app/submit/page.tsx
import React, { Suspense } from 'react';
import Link from 'next/link';
import { getServerSession } from 'next-auth';
import { SubmitForm } from '@/components/SubmitForm';
import { authOptions } from '@/lib/auth';
import { getTrustTier } from '@/lib/trust';
import { canBulkSubmit } from '@/lib/bulkLimits';

export const metadata = {
  title: 'Submit a ROM hack — HackHash',
};

export default async function SubmitPage() {
  const user = (await getServerSession(authOptions))?.user;
  const showBulk = !!user && canBulkSubmit(getTrustTier(user.trustScore), user.role);

  return (
    <div className="max-w-3xl mx-auto px-4 sm:px-6 py-12">
      <div className="mb-10">
        <span className="text-phosphor text-xs font-mono uppercase tracking-widest">New submission</span>
        <h1 className="font-display text-3xl font-bold mt-2">Submit a ROM hack</h1>
        <p className="text-text-secondary mt-2 max-w-xl">
          Hash your file locally, fill in what you know, and the community takes it from there.
          Your ROM never leaves this browser tab.
        </p>
        {showBulk && (
          <p className="text-xs text-text-muted mt-3">
            Have several versions of the same hack?{' '}
            <Link href="/submit/bulk" className="text-phosphor hover:underline">Submit them all at once</Link>.
            <br />
            Have lots of different hacks?{' '}
            <Link href="/submit/queue" className="text-phosphor hover:underline">Queue them up</Link>.
          </p>
        )}
      </div>
      {/* useSearchParams() (used below to read ?fromSubmission=) requires a
          Suspense boundary in the App Router, or `next build` fails static
          generation for this page — same fix already applied to
          /auth/signin and /auth/error for the same reason. */}
      <Suspense fallback={<div className="h-24 rounded-lg bg-bg-elevated border border-border animate-pulse" />}>
        <SubmitForm />
      </Suspense>
    </div>
  );
}
