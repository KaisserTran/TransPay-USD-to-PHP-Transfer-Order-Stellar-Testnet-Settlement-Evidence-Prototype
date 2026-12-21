/**
 * RATE LIMIT - fixed window, counted in Postgres.
 *
 * One atomic upsert per hit: two requests racing on the same key both land on
 * the same row and the count is exact. No read-then-write window.
 */
import { sql } from 'drizzle-orm'
import { db as liveDb } from '@/src/db/client'
import type { Db } from '@/src/db/client'

export interface RateLimitRule {
  /** Max hits allowed inside one window. */
  limit: number
  windowSeconds: number
}

export interface RateLimitResult {
  allowed: boolean
  count: number
  /** Seconds until the current window ends. */
  retryAfterSeconds: number
}

function positiveIntEnv(name: string, fallback: number): number {
  const raw = process.env[name]?.trim()
  if (!raw) return fallback
  const n = Number(raw)
  if (!Number.isInteger(n) || n <= 0) throw new Error(`${name} must be a positive integer, got "${raw}"`)
  return n
}

/** The rules in use. Env overrides exist so the test scripts can hit the limit fast. */
export const RATE_LIMITS = {
  /** Per signed-in sender. */
  createOrder: {
    limit: positiveIntEnv('RATE_LIMIT_ORDERS_PER_HOUR', 20),
    windowSeconds: 3600,
  },
  /** Per client IP: login + sign-up attempts together. */
  auth: {
    limit: positiveIntEnv('RATE_LIMIT_AUTH_PER_15MIN', 20),
    windowSeconds: 900,
  },
  /** Per client IP: public tracking page views. Reference IDs are sequential, so this slows enumeration. */
  tracking: {
    limit: positiveIntEnv('RATE_LIMIT_TRACKING_PER_MIN', 30),
    windowSeconds: 60,
  },
  /** Per partner API key. */
  partnerApi: {
    limit: positiveIntEnv('RATE_LIMIT_PARTNER_PER_MIN', 60),
    windowSeconds: 60,
  },
} as const satisfies Record<string, RateLimitRule>

export async function hitRateLimit(
  key: string,
  rule: RateLimitRule,
  now: Date = new Date(),
  db: Db = liveDb,
): Promise<RateLimitResult> {
  const windowMs = rule.windowSeconds * 1000
  const windowStart = new Date(Math.floor(now.getTime() / windowMs) * windowMs)

  const rows = await db.execute<{ count: number }>(sql`
    INSERT INTO rate_limit_hits (key, window_start, count)
    VALUES (${key}, ${windowStart.toISOString()}, 1)
    ON CONFLICT (key, window_start)
    DO UPDATE SET count = rate_limit_hits.count + 1
    RETURNING count
  `)
  const count = Number(rows[0]?.count)
  const retryAfterSeconds = Math.max(1, Math.ceil((windowStart.getTime() + windowMs - now.getTime()) / 1000))
  return { allowed: count <= rule.limit, count, retryAfterSeconds }
}

/** Drop windows that ended long ago. Called by the worker's housekeeping pass. */
export async function pruneRateLimits(now: Date = new Date(), db: Db = liveDb): Promise<number> {
  const cutoff = new Date(now.getTime() - 24 * 3600 * 1000)
  const rows = await db.execute<{ key: string }>(
    sql`DELETE FROM rate_limit_hits WHERE window_start < ${cutoff.toISOString()} RETURNING key`,
  )
  return rows.length
}
