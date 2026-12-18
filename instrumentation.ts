// instrumentation.ts
// Next.js's official hook for running code once when the server starts.
// See: https://nextjs.org/docs/app/building-your-application/optimizing/instrumentation
//
// This file must be in the project root (next to package.json), not in src/.
// It's called automatically by Next.js 14+ when the server initialises.

export async function register() {
  // Only run on the server side (Next.js also calls this hook in the
  // Edge runtime for middleware; we only want this in Node)
  if (process.env.NEXT_RUNTIME === 'nodejs') {
    // NOV-4 (security review): warn-only checks for the two settings that
    // quietly weaken sign-in when wrong. Never throws: a warning must not be
    // able to take a working site down.
    if (process.env.NODE_ENV === 'production' && process.env.NEXT_PHASE !== 'phase-production-build') {
      const secret = process.env.NEXTAUTH_SECRET ?? '';
      if (secret.length < 32 || /^(generate-with|changeme|secret)/i.test(secret)) {
        console.warn(
          '[security] NEXTAUTH_SECRET is missing, shorter than 32 characters, or looks like a placeholder. ' +
            'Generate a real one with `openssl rand -base64 32` and set it in the stack environment.'
        );
      }
      const url = process.env.NEXTAUTH_URL ?? '';
      if (url.startsWith('http://') && !/^http:\/\/(localhost|127\.0\.0\.1)(:|\/|$)/.test(url)) {
        console.warn(
          '[security] NEXTAUTH_URL is plain http:// on a public-looking address, so session cookies are NOT ' +
            'marked Secure. Use the https:// address people actually visit.'
        );
      }
    }
    const { startSyncScheduler } = await import('./src/lib/syncScheduler');
    startSyncScheduler();
  }
}
