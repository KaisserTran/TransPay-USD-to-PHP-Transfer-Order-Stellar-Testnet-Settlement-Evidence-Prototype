/** Phase 2: accounts, sessions and the rate limiter against a real Postgres. */
import { eq } from 'drizzle-orm'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { db } from '@/src/db/client'
import { sessions, users } from '@/src/db/schema'
import { hitRateLimit } from '@/src/auth/rate-limit'
import { SESSION_TTL_SECONDS } from '@/src/auth/roles'
import {
  EmailTakenError,
  createSession,
  createUser,
  deleteSession,
  findSessionUser,
  verifyCredentials,
} from '@/src/auth/users'
import { P2_EMAIL_DOMAIN, cleanupPhase2Data, closeDb, ensureSchema } from '@/src/domain/__tests__/phase2-db'

const email = (name: string) => `${name}${P2_EMAIL_DOMAIN}`

beforeAll(async () => {
  await ensureSchema()
  await cleanupPhase2Data()
})
beforeEach(cleanupPhase2Data)
afterAll(async () => {
  await cleanupPhase2Data()
  await closeDb()
})

describe('users', () => {
  it('normalizes email, stores a hash, never the password', async () => {
    const u = await createUser({ email: `  Alice${P2_EMAIL_DOMAIN.toUpperCase()} `, password: 'alice-password-1', role: 'sender' })
    expect(u.email).toBe(email('alice'))
    const [row] = await db.select().from(users).where(eq(users.id, u.id))
    expect(row.passwordHash).not.toContain('alice-password-1')
  })

  it('rejects a second account with the same email, any case', async () => {
    await createUser({ email: email('bob'), password: 'bob-password-1', role: 'sender' })
    await expect(
      createUser({ email: email('BOB'), password: 'bob-password-2', role: 'operator' }),
    ).rejects.toBeInstanceOf(EmailTakenError)
  })

  it('verifies credentials and returns the role', async () => {
    await createUser({ email: email('ops'), password: 'operator-pass-1', role: 'operator' })
    expect(await verifyCredentials(email('ops'), 'operator-pass-1')).toMatchObject({ role: 'operator' })
    expect(await verifyCredentials(email('ops'), 'wrong-password')).toBeNull()
    expect(await verifyCredentials(email('nobody'), 'operator-pass-1')).toBeNull()
  })
})

describe('sessions', () => {
  it('stores only a hash of the token and resolves it to the user', async () => {
    const u = await createUser({ email: email('carol'), password: 'carol-password', role: 'sender' })
    const { token } = await createSession(u.id)
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/)

    const [row] = await db.select().from(sessions).where(eq(sessions.userId, u.id))
    expect(row.tokenHash).not.toBe(token)
    expect(await findSessionUser(token)).toMatchObject({ id: u.id, role: 'sender' })
  })

  it('stops resolving after expiry and after logout', async () => {
    const u = await createUser({ email: email('dave'), password: 'dave-password', role: 'sender' })
    const t0 = new Date()
    const { token } = await createSession(u.id, t0)
    expect(await findSessionUser(token, new Date(t0.getTime() + (SESSION_TTL_SECONDS + 1) * 1000))).toBeNull()

    await deleteSession(token)
    expect(await findSessionUser(token)).toBeNull()
  })
})

describe('rate limit', () => {
  const rule = { limit: 3, windowSeconds: 60 }
  const t = new Date('2097-06-01T09:00:10.000Z')

  it('allows up to the limit, then refuses inside the same window', async () => {
    const results = []
    for (let i = 0; i < 5; i++) results.push(await hitRateLimit('test:a', rule, t))
    expect(results.map((r) => r.allowed)).toEqual([true, true, true, false, false])
    expect(results[3].retryAfterSeconds).toBe(50)
  })

  it('opens again in the next window', async () => {
    for (let i = 0; i < 4; i++) await hitRateLimit('test:b', rule, t)
    const next = await hitRateLimit('test:b', rule, new Date(t.getTime() + 60_000))
    expect(next).toMatchObject({ allowed: true, count: 1 })
  })

  it('counts exactly under concurrent hits', async () => {
    const results = await Promise.all(Array.from({ length: 10 }, () => hitRateLimit('test:c', rule, t)))
    expect(results.filter((r) => r.allowed)).toHaveLength(3)
    expect(Math.max(...results.map((r) => r.count))).toBe(10)
  })
})
