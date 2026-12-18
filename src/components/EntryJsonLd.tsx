// src/components/EntryJsonLd.tsx
//
// The schema.org description of one entry for search engines (a <script
// type="application/ld+json"> tag). Rendered ONLY for entries that are
// publicly indexable (approved, live): for anything else nothing is emitted,
// so pending/rejected submissions say nothing to crawlers. The JSON goes
// through jsonLdScript(), which makes it safe against a hostile hack name
// containing "</script>". See src/lib/seo.ts.
import React from 'react';
import { entrySeo, jsonLdScript, type EntrySeoInput } from '@/lib/seo';

export function EntryJsonLd({ submission, siteUrl }: { submission: EntrySeoInput; siteUrl: string }) {
  const seo = entrySeo(submission, siteUrl);
  if (!seo.jsonLd) return null;
  return <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLdScript(seo.jsonLd) }} />;
}
