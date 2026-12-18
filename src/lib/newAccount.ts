// src/lib/newAccount.ts
//
// "Is this account brand new?" and what that changes. Sign-in is via GitHub or
// Discord, so a bot cannot register with a throwaway email, but it can still
// create GitHub accounts. New accounts are therefore allowed to take part from
// the first minute, just at a lower speed and with fewer links, until they have
// been around for a day. Accounts that were given a real role (contributor and
// up) are exempt: someone already trusted should not be slowed down.
//
// Zero imports so the routes and tests share it.

export const NEW_ACCOUNT_WINDOW_MS = 24 * 60 * 60 * 1000;

/** createdAt unknown is treated as NEW: the strict side is the safe side. */
export function isNewAccount(createdAt: Date | string | number | null | undefined, now: number = Date.now()): boolean {
  if (createdAt === null || createdAt === undefined) return true;
  const t = new Date(createdAt).getTime();
  if (!Number.isFinite(t)) return true;
  return now - t < NEW_ACCOUNT_WINDOW_MS;
}

/** Only accounts with no role beyond the default are "probationary". */
export function isProbationary(role: string | null | undefined, createdAt: Date | string | number | null | undefined, now?: number): boolean {
  if (role && role !== 'GUEST') return false;
  return isNewAccount(createdAt, now);
}

/** Submissions a brand-new account may create in any rolling hour (single or bulk rows). */
export const NEW_ACCOUNT_SUBMISSIONS_PER_HOUR = 10;
/** Comments a brand-new account may post in any rolling hour, even if the burst limiter resets. */
export const NEW_ACCOUNT_COMMENTS_PER_HOUR = 6;
/** Comments anyone may post in any rolling hour (backstop behind the per-10-minute limiter). */
export const COMMENTS_PER_HOUR = 40;

export const NEW_ACCOUNT_SUBMISSION_MESSAGE =
  'New accounts can add a limited number of submissions per hour for their first day. Please try again a bit later.';
