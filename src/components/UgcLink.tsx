// src/components/UgcLink.tsx
//
// A link to an address somebody typed into the site (source page, release
// page, GitHub, Wikipedia ...). Server- and client-safe (no hooks).
//
//  - If the address is not a plain http(s) address, NO link is rendered: the
//    children are shown as ordinary text instead (a javascript: link already in
//    the database stays harmless).
//  - Real links open in a new tab and carry rel="nofollow ugc noopener
//    noreferrer": search engines are told not to credit them, so planting links
//    on entries earns a spammer nothing.
import React from 'react';
import { safeHref, UGC_LINK_REL } from '@/lib/safeUrl';

export function UgcLink({
  href,
  className,
  title,
  children,
}: {
  href: unknown;
  className?: string;
  title?: string;
  children: React.ReactNode;
}) {
  const safe = safeHref(href);
  if (!safe) {
    return (
      <span className={className} title={title}>
        {children}
      </span>
    );
  }
  return (
    <a href={safe} target="_blank" rel={UGC_LINK_REL} className={className} title={title}>
      {children}
    </a>
  );
}
