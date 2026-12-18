// src/app/notifications/layout.tsx
//
// Never listed by search engines: this area is private, per-person, or made of endless search/filter
// views. Set HERE (a layout) rather than on each page because some pages below are client components,
// which cannot export metadata, and because pages here that are prerendered at build must not fall back
// to the root's "indexable" default.
import React from 'react';
import type { Metadata } from 'next';
import { ROBOTS_NOINDEX } from '@/lib/seo';

export const metadata: Metadata = { robots: ROBOTS_NOINDEX };

export default function Layout({ children }: { children: React.ReactNode }) {
  return <>{children}</>;
}
