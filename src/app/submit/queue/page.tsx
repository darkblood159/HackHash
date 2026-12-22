// src/app/submit/queue/page.tsx
import React from 'react';
import Link from 'next/link';
import { QueueForm } from '@/components/queue/QueueForm';
import { BulkGate } from '@/components/bulk/BulkGate';

export const metadata = { title: 'Submit many hacks — HackHash' };

export default function QueuePage() {
  return (
    <div className="max-w-3xl mx-auto px-4 sm:px-6 py-12">
      <h1 className="font-display text-3xl font-bold">Submit many hacks</h1>
      <p className="text-text-secondary mt-2 mb-2">
        Drop the ROMs and patches, set what they share, check the list and submit.
      </p>
      <p className="text-xs text-text-muted mb-8">
        Many versions of one hack? <Link href="/submit/bulk" className="text-phosphor hover:underline">Use this instead</Link>.
      </p>
      <BulkGate>
        <QueueForm />
      </BulkGate>
    </div>
  );
}
