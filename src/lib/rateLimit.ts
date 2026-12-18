// src/lib/rateLimit.ts
//
// Rate limiting. The limits themselves, the mode choice, the in-memory
// limiter and the IP reader live in rateLimitCore.ts (no dependencies, unit
// tested); this file connects them to Upstash Redis and to Next's responses.
//
// MODES (see resolveRateLimitMode):
//   redis  - UPSTASH_REDIS_REST_URL/TOKEN set: shared counters via
//            @upstash/ratelimit (REST, so it works from behind Cloudflare +
//            Nginx Proxy Manager with nothing extra to open).
//   memory - no Upstash, but running in production (or RATE_LIMIT_MEMORY=true):
//            the SAME limits, counted in this process. Per container and reset
//            on restart; right for a single self-hosted instance.
//   off    - development, or RATE_LIMIT_MEMORY=false.
//
// Callers do not care which mode is active: every check*RateLimit() below
// returns the same RateLimitResult.

import { Ratelimit } from '@upstash/ratelimit';
import { Redis } from '@upstash/redis';
import { NextResponse } from 'next/server';
import {
  RATE_LIMIT_POLICIES,
  MemoryRateLimiter,
  parseWindowMs,
  resolveRateLimitMode,
  getClientIp as coreGetClientIp,
  type LimiterName,
  type RateLimitMode,
  type RateLimitResult,
} from './rateLimitCore';

export type { RateLimitResult, RateLimitMode, LimiterName } from './rateLimitCore';

export const rateLimitMode: RateLimitMode = resolveRateLimitMode({
  UPSTASH_REDIS_REST_URL: process.env.UPSTASH_REDIS_REST_URL,
  UPSTASH_REDIS_REST_TOKEN: process.env.UPSTASH_REDIS_REST_TOKEN,
  NODE_ENV: process.env.NODE_ENV,
  RATE_LIMIT_MEMORY: process.env.RATE_LIMIT_MEMORY,
});

/** Kept for existing imports: true whenever ANY limiting is active. */
export const rateLimitingEnabled = rateLimitMode !== 'off';

// Logged once per process (module evaluated once), not per request.
if (rateLimitMode === 'memory') {
  console.warn(
    '[rateLimit] UPSTASH_REDIS_REST_URL / UPSTASH_REDIS_REST_TOKEN not set: rate limiting is ON in ' +
      'in-memory mode (per container, resets on restart). Set both for shared, persistent limits.'
  );
} else if (rateLimitMode === 'off') {
  console.warn(
    '[rateLimit] rate limiting is OFF (no Upstash credentials and not running in production). ' +
      'Set UPSTASH_REDIS_REST_URL / UPSTASH_REDIS_REST_TOKEN, or run with NODE_ENV=production, before going public.'
  );
}

interface Limiter {
  limit(identifier: string): Promise<RateLimitResult>;
}

// globalThis-cached for the same reason src/lib/prisma.ts caches its client: one set of
// limiters/counters for the whole server process, not one per hot reload or per route bundle.
const g = globalThis as unknown as {
  __hackhashRedis?: Redis | null;
  __hackhashLimiters?: Record<LimiterName, Limiter> | null;
};

const redis: Redis | null =
  g.__hackhashRedis !== undefined ? g.__hackhashRedis : rateLimitMode === 'redis' ? Redis.fromEnv() : null;
g.__hackhashRedis = redis;

function buildLimiters(): Record<LimiterName, Limiter> | null {
  if (rateLimitMode === 'off') return null;
  const out = {} as Record<LimiterName, Limiter>;
  for (const name of Object.keys(RATE_LIMIT_POLICIES) as LimiterName[]) {
    const p = RATE_LIMIT_POLICIES[name];
    if (rateLimitMode === 'redis' && redis) {
      const rl = new Ratelimit({
        redis,
        limiter: Ratelimit.slidingWindow(p.limit, p.window),
        analytics: true,
        prefix: p.prefix,
      });
      out[name] = { limit: (id) => rl.limit(id) };
    } else {
      const ml = new MemoryRateLimiter(p.limit, parseWindowMs(p.window));
      out[name] = { limit: (id) => ml.limitFor(id) };
    }
  }
  return out;
}

const limiters: Record<LimiterName, Limiter> | null =
  g.__hackhashLimiters !== undefined ? g.__hackhashLimiters : buildLimiters();
g.__hackhashLimiters = limiters;

const UNLIMITED: RateLimitResult = { success: true, limit: Number.POSITIVE_INFINITY, remaining: Number.POSITIVE_INFINITY, reset: 0 };

async function check(name: LimiterName, identifier: string): Promise<RateLimitResult> {
  if (!limiters) return UNLIMITED;
  return limiters[name].limit(identifier);
}

// --- existing limits ---
export const checkSubmissionsRateLimit = (id: string) => check('submissions', id);
export const checkVerifyRateLimit = (id: string) => check('verify', id);
export const checkReportRateLimit = (id: string) => check('report', id);
export const checkSearchRateLimit = (id: string) => check('search', id);
export const checkPatchUploadRateLimit = (id: string) => check('patchUpload', id);
export const checkPatchChunkRateLimit = (id: string) => check('patchChunk', id);
export const checkBulkSubmissionsRateLimit = (id: string) => check('bulkSubmissions', id);
export const checkBulkPatchUploadRateLimit = (id: string) => check('bulkPatchUpload', id);
export const checkBulkPrecheckRateLimit = (id: string) => check('bulkPrecheck', id);
// --- added for the public launch ---
export const checkCommentRateLimit = (userId: string) => check('comment', userId);
export const checkNewAccountCommentRateLimit = (userId: string) => check('commentNewAccount', userId);
export const checkChangeRequestRateLimit = (userId: string) => check('changeRequest', userId);
export const checkContentCreateRateLimit = (userId: string) => check('contentCreate', userId);
export const checkPublicReadRateLimit = (ip: string) => check('publicRead', ip);
export const checkDataExportRateLimit = (ip: string) => check('dataExport', ip);
/** One shared bucket for all exports regardless of who asks (does not trust the IP header). */
export const checkGlobalDataExportRateLimit = () => check('dataExportGlobal', 'all');

/** See rateLimitCore.getClientIp for what is trusted and why. */
export const getClientIp = coreGetClientIp;

/** Standard 429 response, headers matching the RateLimitResult that produced it. */
export function rateLimitedResponse(result: RateLimitResult): NextResponse {
  const retryAfterSeconds = Math.max(0, Math.ceil((result.reset - Date.now()) / 1000));
  return NextResponse.json(
    { error: 'Too many requests — please slow down and try again shortly.' },
    {
      status: 429,
      headers: {
        'Retry-After': String(retryAfterSeconds),
        'X-RateLimit-Limit': String(result.limit),
        'X-RateLimit-Remaining': String(result.remaining),
        'X-RateLimit-Reset': String(result.reset),
      },
    }
  );
}
