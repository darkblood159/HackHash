// src/lib/siteUrl.ts
//
// The public address of the site, for canonical links, the sitemap, robots.txt
// and link previews. It comes from NEXTAUTH_URL because that is the one address
// variable the Docker compose files already hand to the container (and sign-in
// needs it to be right anyway). Read at REQUEST time, never at build time: the
// image is built without it, so a value baked in at build would be wrong.
// Zero imports.

export const FALLBACK_SITE_URL = 'http://localhost:3000';

/** Origin only (no path, no trailing slash) of a valid http(s) URL, else the fallback. */
export function resolveSiteUrl(raw: string | null | undefined): string {
  if (!raw) return FALLBACK_SITE_URL;
  try {
    const u = new URL(raw.trim());
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return FALLBACK_SITE_URL;
    return u.origin;
  } catch {
    return FALLBACK_SITE_URL;
  }
}

export function getSiteUrl(): string {
  return resolveSiteUrl(process.env.NEXTAUTH_URL);
}

/** `path` must start with "/". */
export function absoluteUrl(path: string, base: string = getSiteUrl()): string {
  return `${base}${path.startsWith('/') ? path : `/${path}`}`;
}
