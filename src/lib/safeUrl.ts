// src/lib/safeUrl.ts
//
// One definition of "a link we are willing to show people", shared by the
// validators (what may be SAVED) and the components (what may be RENDERED).
// Zero imports so client and server code and the tests all use the same file.
//
// Why this exists: zod's `.url()` only checks that `new URL(x)` does not
// throw, so `javascript:alert(1)`, `data:text/html,...` and `vbscript:` all
// passed it, and the stored value was then put straight into an <a href>.
// React 18 renders those as live links, so anyone with a login could plant a
// link on a public entry that runs script in the site's origin when an admin
// reviewing the queue (or anyone) clicked it. The rule is therefore: ONLY
// http: and https:, a real host, no embedded credentials, a sane length.
//
// Applied twice on purpose (validate on write, check again on read): rows
// saved before this rule existed are still in the database, and the render
// check is what protects them.

export const MAX_URL_LENGTH = 1000;

/** What every user-supplied link carries: no search-ranking credit for spam, no window.opener. */
export const UGC_LINK_REL = 'nofollow ugc noopener noreferrer';

/**
 * Parses `raw` as an http(s) web address, or returns null.
 * Rejects: non-strings, empty, over MAX_URL_LENGTH, anything the URL parser
 * cannot read, any scheme other than http/https (after the parser has
 * normalised away tabs/newlines/leading control characters, so "java\nscript:"
 * and " javascript:" are judged as what a browser would make of them), URLs
 * with a username or password (https://google.com@evil.example), and
 * addresses without a host.
 */
export function parseHttpUrl(raw: unknown): URL | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (trimmed.length === 0 || trimmed.length > MAX_URL_LENGTH) return null;
  let url: URL;
  try {
    url = new URL(trimmed);
  } catch {
    return null;
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
  if (url.username !== '' || url.password !== '') return null;
  if (url.hostname === '') return null;
  return url;
}

export function isSafeHttpUrl(raw: unknown): boolean {
  return parseHttpUrl(raw) !== null;
}

/**
 * The string to put in an href: the parser's own normalised form of a valid
 * http(s) address, or undefined (render no link). The normalised form is used
 * rather than the raw text so what the browser is given is exactly what was
 * checked.
 */
export function safeHref(raw: unknown): string | undefined {
  return parseHttpUrl(raw)?.href;
}
