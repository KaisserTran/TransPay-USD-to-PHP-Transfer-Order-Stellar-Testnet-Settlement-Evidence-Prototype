/**
 * Phase 2 D3: partner API keys. Shown once, stored hashed, refused when
 * malformed, unknown or revoked.
 */
import { eq } from 'drizzle-orm'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { db } from '@/src/db/client'
import { partnerApiKeys } from '@/src/db/schema'
import { issueApiKey, revokeApiKey, verifyApiKey } from '@/src/auth/api-keys'
import { cleanupPhase2Data, closeDb, ensureSchema } from '@/src/domain/__tests__/phase2-db'

beforeAll(async () => {
  await ensureSchema()
  await cleanupPhase2Data()
})
beforeEach(cleanupPhase2Data)
afterAll(async () => {
  await cleanupPhase2Data()
  await closeDb()
})

describe('partner API keys', () => {
  it('issues a key that verifies, and stores only its hash', async () => {
    const key = await issueApiKey('test:partner-a')
    expect(key.apiKey).toMatch(/^tpk_[0-9a-f]{12}_[A-Za-z0-9_-]{43}$/)
    const partner = await verifyApiKey(key.apiKey)
    expect(partner).toMatchObject({ partnerName: 'test:partner-a', keyPrefix: key.keyPrefix })

    const [row] = await db.select().from(partnerApiKeys).where(eq(partnerApiKeys.id, key.keyId))
    expect(JSON.stringify(row)).not.toContain(key.apiKey.split('_')[2])
  })

  it('refuses missing, malformed, wrong-secret and unknown-prefix keys', async () => {
    const key = await issueApiKey('test:partner-b')
    const flipped = key.apiKey.slice(0, -1) + (key.apiKey.endsWith('A') ? 'B' : 'A')
    for (const bad of [null, '', 'nope', key.apiKey + 'x', flipped, `tpk_000000000000_${key.apiKey.slice(-43)}`]) {
      expect(await verifyApiKey(bad)).toBeNull()
    }
  })

  it('refuses a revoked key', async () => {
    const key = await issueApiKey('test:partner-c')
    expect(await revokeApiKey(key.keyPrefix)).toBe(true)
    expect(await verifyApiKey(key.apiKey)).toBeNull()
    expect(await revokeApiKey(key.keyPrefix)).toBe(false)
  })
})
