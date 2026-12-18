// src/lib/commentGuard.ts
//
// Cheap, explainable spam rules for comments. Zero imports. These are NOT
// content moderation (admins can delete comments and ban users); they stop the
// two things bots actually do: post the same promotional text over and over,
// and drop links.
//
// Link counting is deliberately narrow: an explicit scheme (http://, https://),
// "www." or the common evasion "hxxp". Bare words like "patch.zip" or "rom.sfc"
// (a real TLD, and a file name ROM hackers write constantly) must NOT count.

const LINK_RE = /\b(?:h(?:tt|xx)ps?:\/\/|www\.)[^\s<>"')\]]+/gi;

export const MAX_LINKS_NEW_ACCOUNT = 1;
export const MAX_LINKS_ESTABLISHED = 4;
/** How far back an identical comment by the same person counts as a repeat. */
export const DUPLICATE_WINDOW_MS = 10 * 60 * 1000;

export function countLinks(text: string): number {
  return (text.match(LINK_RE) ?? []).length;
}

/**
 * Comparison form for "is this the same comment again": case, spacing, links and
 * punctuation are ignored, so changing one URL or adding "!!" does not dodge it.
 */
export function normalizeForDuplicate(text: string): string {
  return text
    .toLowerCase()
    .replace(LINK_RE, ' ')
    // keep ASCII letters/digits and the letters of other scripts (Latin-1/Cyrillic/Greek ..., kana,
    // CJK ideographs, Hangul, full-width letters and digits); drop ASCII punctuation, general
    // punctuation (smart quotes, dashes) and CJK/full-width punctuation. No \p{L}: the build
    // targets old JS, so the ranges are spelled out.
    .replace(/[^a-z0-9\u00c0-\u1fff\u2c00-\u2fdf\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af\uff10-\uff19\uff21-\uff3a\uff41-\uff5a\uff66-\uff9f]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export type CommentVerdict = { ok: true } | { ok: false; reason: 'too_many_links' | 'links_only' | 'empty'; message: string };

export function evaluateComment(text: string, opts: { newAccount: boolean }): CommentVerdict {
  const trimmed = text.trim();
  if (!trimmed) return { ok: false, reason: 'empty', message: 'Write something first.' };
  const links = countLinks(trimmed);
  const max = opts.newAccount ? MAX_LINKS_NEW_ACCOUNT : MAX_LINKS_ESTABLISHED;
  if (links > max) {
    return {
      ok: false,
      reason: 'too_many_links',
      message: opts.newAccount
        ? 'Comments from new accounts can include one link. Remove some links, or try again tomorrow.'
        : `Comments can include up to ${MAX_LINKS_ESTABLISHED} links.`,
    };
  }
  if (links > 0 && normalizeForDuplicate(trimmed).length === 0) {
    return { ok: false, reason: 'links_only', message: 'Please add some words to go with the link.' };
  }
  return { ok: true };
}

/** True if `candidate` repeats any of `recent` (same person, last DUPLICATE_WINDOW_MS). */
export function isRepeat(candidate: string, recent: string[]): boolean {
  const n = normalizeForDuplicate(candidate);
  if (!n) return false;
  return recent.some((r) => normalizeForDuplicate(r) === n);
}
