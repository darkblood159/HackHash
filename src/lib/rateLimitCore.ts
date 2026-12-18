// src/lib/rateLimitCore.ts
//
// The dependency-free half of rate limiting: the table of limits, how the mode
// (Redis / in-memory / off) is chosen, an in-memory limiter, and how the
// visitor's IP is read. No imports, so it is unit-testable and rateLimit.ts
// (which needs Upstash and Next) stays a thin layer over it.
//
// WHY AN IN-MEMORY MODE EXISTS: before this, with no Upstash credentials every
// limit was silently OFF, and the Docker compose files only pass Upstash
// variables through if the operator sets them. A public site that is
// unprotected unless an optional account was created elsewhere is the wrong
// default. In production the app now limits itself, in this process's memory,
// when Redis is not configured. The honest limits of that: it is per
// container (resets on restart; two containers would each allow the full
// amount), which is fine for a single self-hosted instance and is exactly
// what Redis is for when it grows.

export interface RateLimitResult {
  success: boolean;
  limit: number;
  remaining: number;
  /** Unix ms timestamp when a slot frees up. 0 when rate limiting is off. */
  reset: number;
}

export type RateLimitMode = 'redis' | 'memory' | 'off';

/**
 * Every limit in one place. `window` uses Upstash's duration syntax
 * ("10 s", "10 m", "1 h"); the in-memory limiter reads the same string, so the
 * two modes can never drift. The first nine entries are the limits that
 * existed before this table and keep their exact numbers and Redis key
 * prefixes (changing a prefix would silently reset everyone's counters).
 * Not researched numbers: starting points that are easy to tune HERE.
 */
export const RATE_LIMIT_POLICIES = {
  // ---- existing limits (unchanged) ----
  submissions: { limit: 10, window: '10 m', prefix: 'ratelimit:submissions' }, // by user id
  patchUpload: { limit: 10, window: '10 m', prefix: 'ratelimit:patch-upload' }, // by user id
  patchChunk: { limit: 400, window: '10 m', prefix: 'ratelimit:patch-chunk' }, // by user id
  bulkSubmissions: { limit: 30, window: '10 m', prefix: 'ratelimit:bulk-submissions' },
  bulkPatchUpload: { limit: 30, window: '10 m', prefix: 'ratelimit:bulk-patch-upload' },
  bulkPrecheck: { limit: 60, window: '10 m', prefix: 'ratelimit:bulk-precheck' },
  verify: { limit: 30, window: '10 m', prefix: 'ratelimit:verify' }, // by user id
  search: { limit: 30, window: '10 s', prefix: 'ratelimit:search' }, // by IP (no session)
  report: { limit: 15, window: '10 m', prefix: 'ratelimit:report' }, // by user id
  // ---- added when the site went public ----
  // Comments: a person writing a few comments is normal; a script is not. Accounts
  // younger than 24h get the tighter bucket (see newAccount.ts).
  comment: { limit: 10, window: '10 m', prefix: 'ratelimit:comment' }, // by user id
  commentNewAccount: { limit: 3, window: '10 m', prefix: 'ratelimit:comment-new' }, // by user id
  changeRequest: { limit: 10, window: '10 m', prefix: 'ratelimit:change-request' }, // by user id
  // Creating shared records other people then see and pick from: alternate formats,
  // base ROM suggestions, authors, franchises, duplicate reports.
  contentCreate: { limit: 20, window: '10 m', prefix: 'ratelimit:content-create' }, // by user id
  // Public read endpoints with no session (the JSON behind the pages). Generous for a
  // person browsing, low enough to make bulk scraping through the API slow.
  publicRead: { limit: 240, window: '1 m', prefix: 'ratelimit:public-read' }, // by IP
  // Whole-database exports build a large file per request. Per IP, and a ceiling over
  // everyone together (the IP header can be forged if the app port is reachable
  // directly, so the global one does not depend on it).
  dataExport: { limit: 6, window: '10 m', prefix: 'ratelimit:data-export' }, // by IP
  dataExportGlobal: { limit: 120, window: '10 m', prefix: 'ratelimit:data-export-global' }, // one shared key
} as const;

export type LimiterName = keyof typeof RATE_LIMIT_POLICIES;

const UNIT_MS: Record<string, number> = { s: 1000, m: 60_000, h: 3_600_000, d: 86_400_000 };

/** "10 m" -> 600000. Throws on anything else so a typo in the table fails loudly at startup. */
export function parseWindowMs(window: string): number {
  const m = /^(\d+)\s*(s|m|h|d)$/.exec(window.trim());
  if (!m) throw new Error(`Bad rate limit window: ${JSON.stringify(window)}`);
  return parseInt(m[1], 10) * UNIT_MS[m[2]];
}

export interface RateLimitEnv {
  UPSTASH_REDIS_REST_URL?: string;
  UPSTASH_REDIS_REST_TOKEN?: string;
  NODE_ENV?: string;
  RATE_LIMIT_MEMORY?: string;
}

/**
 *  - both Upstash variables set          -> 'redis' (shared, survives restarts)
 *  - else RATE_LIMIT_MEMORY=false        -> 'off'   (explicit opt-out)
 *  - else RATE_LIMIT_MEMORY=true, or in production -> 'memory'
 *  - else (development, tests)           -> 'off'   (limits would only get in the way)
 */
export function resolveRateLimitMode(env: RateLimitEnv): RateLimitMode {
  if (env.UPSTASH_REDIS_REST_URL && env.UPSTASH_REDIS_REST_TOKEN) return 'redis';
  if (env.RATE_LIMIT_MEMORY === 'false') return 'off';
  if (env.RATE_LIMIT_MEMORY === 'true' || env.NODE_ENV === 'production') return 'memory';
  return 'off';
}

/**
 * Sliding-window-log limiter in process memory. Same observable behavior as
 * Upstash's slidingWindow: at most `limit` hits in any `windowMs`; a rejected
 * attempt is not recorded (a blocked client does not extend its own block).
 *
 * Memory is bounded: at most `maxKeys` identifiers are tracked (an attacker
 * rotating IPs cannot grow it without limit; the oldest-tracked are dropped
 * first), and expired identifiers are swept as the table fills.
 */
export class MemoryRateLimiter {
  private hits = new Map<string, number[]>();
  private sinceSweep = 0;

  constructor(
    private readonly limit: number,
    private readonly windowMs: number,
    private readonly now: () => number = Date.now,
    private readonly maxKeys: number = 20_000,
  ) {}

  /** Identifiers currently tracked (for tests and the admin readout). */
  get size(): number {
    return this.hits.size;
  }

  async limitFor(identifier: string): Promise<RateLimitResult> {
    const t = this.now();
    const cutoff = t - this.windowMs;
    let list = this.hits.get(identifier);
    if (list) {
      // timestamps are appended in order, so expired ones are a prefix
      let drop = 0;
      while (drop < list.length && list[drop] <= cutoff) drop++;
      if (drop > 0) list = list.slice(drop);
    } else {
      list = [];
    }

    if (list.length >= this.limit) {
      this.hits.set(identifier, list); // keep the pruned list; do NOT record this attempt
      this.maybeSweep(t);
      return { success: false, limit: this.limit, remaining: 0, reset: list[0] + this.windowMs };
    }

    list.push(t);
    // re-insert so the most recently active identifiers are the last evicted
    this.hits.delete(identifier);
    this.hits.set(identifier, list);
    this.maybeSweep(t);
    return {
      success: true,
      limit: this.limit,
      remaining: this.limit - list.length,
      reset: list[0] + this.windowMs,
    };
  }

  private maybeSweep(t: number): void {
    this.sinceSweep++;
    if (this.hits.size <= this.maxKeys && this.sinceSweep < 1000) return;
    this.sinceSweep = 0;
    const cutoff = t - this.windowMs;
    this.hits.forEach((list, key) => {
      if (list.length === 0 || list[list.length - 1] <= cutoff) this.hits.delete(key);
    });
    // still too many live identifiers: drop the least-recently-active until it fits
    if (this.hits.size > this.maxKeys) {
      const excess = this.hits.size - this.maxKeys;
      const keys = Array.from(this.hits.keys()).slice(0, excess);
      for (const k of keys) this.hits.delete(k);
    }
  }
}

/**
 * Best-effort visitor IP, for the limits that have no session to key on. This
 * deployment sits behind Cloudflare -> Nginx Proxy Manager -> the container, so
 * CF-Connecting-IP is trusted first, then the first X-Forwarded-For entry, then
 * X-Real-IP; otherwise 'unknown' (everyone unidentified shares one bucket).
 *
 * SECURITY NOTE: these headers are only trustworthy if the app can ONLY be
 * reached through that proxy chain. If the container's port is also reachable
 * directly (the portainer stack publishes 3001), a client can send its own
 * CF-Connecting-IP and pick a new "IP" per request. The ceiling limits that do
 * not depend on the IP (dataExportGlobal, every per-user limit) are the backstop;
 * the real fix is firewalling the port to the proxy host.
 *
 * The value is cut to 64 characters so a forged giant header cannot be used to
 * bloat the in-memory table keys.
 */
export function getClientIp(req: { headers: { get(name: string): string | null } }): string {
  const clean = (v: string | null | undefined): string | null => {
    if (!v) return null;
    const t = v.trim().slice(0, 64);
    return t || null;
  };
  const cf = clean(req.headers.get('cf-connecting-ip'));
  if (cf) return cf;
  const xff = clean(req.headers.get('x-forwarded-for')?.split(',')[0]);
  if (xff) return xff;
  const real = clean(req.headers.get('x-real-ip'));
  if (real) return real;
  return 'unknown';
}
