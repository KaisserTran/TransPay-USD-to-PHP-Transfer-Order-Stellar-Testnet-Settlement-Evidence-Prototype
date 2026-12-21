/**
 * SERVER-ONLY. Session cookie handling for route handlers.
 *
 * The cookie is httpOnly (no script can read it), SameSite=Lax (a cross-site
 * POST does not carry it, which is the CSRF guard for these JSON routes), and
 * Secure outside local development.
 */
import type { NextResponse } from 'next/server'
import { SESSION_COOKIE, SESSION_TTL_SECONDS } from '@/src/auth/roles'
import type { UserRole } from '@/src/auth/roles'
import { verifyApiKey } from '@/src/auth/api-keys'
import type { Partner } from '@/src/auth/api-keys'
import { RATE_LIMITS, hitRateLimit } from '@/src/auth/rate-limit'
import type { RateLimitRule } from '@/src/auth/rate-limit'
import { findSessionUser } from '@/src/auth/users'
import type { SessionUser } from '@/src/auth/users'
import { HttpError, forbidden, rateLimited, unauthorized } from './http'

/** Raw cookie value, read from the request header. */
export function readSessionToken(req: Request): string | null {
  const header = req.headers.get('cookie')
  if (!header) return null
  for (const part of header.split(';')) {
    const eq = part.indexOf('=')
    if (eq === -1) continue
    if (part.slice(0, eq).trim() === SESSION_COOKIE) {
      const value = part.slice(eq + 1).trim()
      // 32 random bytes in base64url = 43 chars. Anything else never hits the DB.
      return /^[A-Za-z0-9_-]{43}$/.test(value) ? value : null
    }
  }
  return null
}

export async function currentUser(req: Request): Promise<SessionUser | null> {
  const token = readSessionToken(req)
  return token ? findSessionUser(token) : null
}

/** 401 when signed out, 403 when signed in with another role. */
export async function requireUser(req: Request, role: UserRole): Promise<SessionUser> {
  const user = await currentUser(req)
  if (!user) throw unauthorized()
  if (user.role !== role) throw forbidden()
  return user
}

export function setSessionCookie(res: NextResponse, token: string): void {
  res.cookies.set(SESSION_COOKIE, token, {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    path: '/',
    maxAge: SESSION_TTL_SECONDS,
  })
}

export function clearSessionCookie(res: NextResponse): void {
  res.cookies.set(SESSION_COOKIE, '', { httpOnly: true, sameSite: 'lax', path: '/', maxAge: 0 })
}

/**
 * Client IP for per-IP limits.
 *
 * The FIRST X-Forwarded-For entry is whatever the client chose to send, so
 * trusting it lets anyone reset their limit by changing a header. Prefer
 * X-Real-IP, set by the hosting proxy, then the LAST X-Forwarded-For entry,
 * which is the one our own proxy appended. Locally neither header exists.
 */
export function clientIp(req: { headers: Headers }): string {
  const real = req.headers.get('x-real-ip')?.trim()
  if (real) return real
  const last = req.headers.get('x-forwarded-for')?.split(',').pop()?.trim()
  return last || 'local'
}

/** Counts one hit and throws 429 once the window is full. */
export async function enforceRateLimit(key: string, rule: RateLimitRule): Promise<void> {
  const r = await hitRateLimit(key, rule)
  if (!r.allowed) throw rateLimited(r.retryAfterSeconds)
}

/**
 * Partner API: the key from the `X-API-Key` header, then a per-key rate limit.
 * Missing, malformed, unknown and revoked keys all get the same 401.
 */
export async function requirePartner(req: Request): Promise<Partner> {
  const partner = await verifyApiKey(req.headers.get('x-api-key')?.trim())
  if (!partner) throw new HttpError(401, 'invalid_api_key', 'A valid API key is required.')
  await enforceRateLimit(`partner:key:${partner.keyId}`, RATE_LIMITS.partnerApi)
  return partner
}
