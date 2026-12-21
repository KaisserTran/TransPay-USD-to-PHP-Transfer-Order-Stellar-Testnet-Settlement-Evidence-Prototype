/**
 * USERS & SESSIONS (Phase 2).
 *
 * The cookie carries a random 32-byte token; the DB stores only its SHA-256.
 * A leaked database row therefore cannot be replayed as a cookie.
 */
import { createHash, randomBytes } from 'node:crypto'
import { and, eq, gt } from 'drizzle-orm'
import { db as liveDb } from '@/src/db/client'
import type { Db } from '@/src/db/client'
import { isUniqueViolation } from '@/src/db/repo/errors'
import { sessions, users } from '@/src/db/schema'
import { dummyPasswordHash, hashPassword, verifyPassword } from './password'
import { SESSION_TTL_SECONDS } from './roles'
import type { UserRole } from './roles'

export type User = typeof users.$inferSelect

/** What the web layer may see of a user. Never includes the password hash. */
export interface SessionUser {
  id: string
  email: string
  role: UserRole
}

export class EmailTakenError extends Error {
  constructor() {
    super('email already registered')
    this.name = 'EmailTakenError'
  }
}

export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase()
}

const hashToken = (raw: string) => createHash('sha256').update(raw).digest('hex')

export async function createUser(
  input: { email: string; password: string; role: UserRole },
  db: Db = liveDb,
): Promise<SessionUser> {
  const passwordHash = await hashPassword(input.password)
  try {
    const [row] = await db
      .insert(users)
      .values({ email: normalizeEmail(input.email), passwordHash, role: input.role })
      .returning({ id: users.id, email: users.email, role: users.role })
    return row
  } catch (e) {
    if (isUniqueViolation(e, 'users_email_key')) throw new EmailTakenError()
    throw e
  }
}

/** Returns the user on a correct email + password, else null. Same cost either way. */
export async function verifyCredentials(
  email: string,
  password: string,
  db: Db = liveDb,
): Promise<SessionUser | null> {
  const [row] = await db.select().from(users).where(eq(users.email, normalizeEmail(email))).limit(1)
  if (!row) {
    await verifyPassword(password, await dummyPasswordHash())
    return null
  }
  const ok = await verifyPassword(password, row.passwordHash)
  return ok ? { id: row.id, email: row.email, role: row.role } : null
}

/** Opens a session and returns the RAW token for the cookie. Store nothing else. */
export async function createSession(
  userId: string,
  now: Date = new Date(),
  db: Db = liveDb,
): Promise<{ token: string; expiresAt: Date }> {
  const token = randomBytes(32).toString('base64url')
  const expiresAt = new Date(now.getTime() + SESSION_TTL_SECONDS * 1000)
  await db.insert(sessions).values({ tokenHash: hashToken(token), userId, expiresAt })
  return { token, expiresAt }
}

export async function findSessionUser(
  token: string,
  now: Date = new Date(),
  db: Db = liveDb,
): Promise<SessionUser | null> {
  const [row] = await db
    .select({ id: users.id, email: users.email, role: users.role })
    .from(sessions)
    .innerJoin(users, eq(users.id, sessions.userId))
    .where(and(eq(sessions.tokenHash, hashToken(token)), gt(sessions.expiresAt, now)))
    .limit(1)
  return row ?? null
}

export async function deleteSession(token: string, db: Db = liveDb): Promise<void> {
  await db.delete(sessions).where(eq(sessions.tokenHash, hashToken(token)))
}
