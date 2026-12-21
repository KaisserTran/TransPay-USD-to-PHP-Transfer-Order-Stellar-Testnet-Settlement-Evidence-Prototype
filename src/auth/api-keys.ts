/**
 * PARTNER API KEYS (Phase 2, D3).
 *
 * Format: `tpk_<prefix>_<secret>`
 *   prefix  12 hex chars, public, stored in clear to find the row
 *   secret  32 random bytes, base64url, shown ONCE at issuance
 *
 * Only SHA-256 of the whole key is stored. A fast hash is enough here: the
 * secret has 256 bits of entropy, so there is nothing to brute-force, unlike a
 * password. Comparison is constant-time.
 */
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'
import { and, eq, isNull } from 'drizzle-orm'
import { db as liveDb } from '@/src/db/client'
import type { Db } from '@/src/db/client'
import { partnerApiKeys } from '@/src/db/schema'

const KEY_RE = /^tpk_([0-9a-f]{12})_([A-Za-z0-9_-]{43})$/

const sha256 = (s: string) => createHash('sha256').update(s).digest()

export interface Partner {
  keyId: string
  partnerName: string
  keyPrefix: string
}

export interface IssuedKey extends Partner {
  /** The full key. Shown once, never stored, never logged. */
  apiKey: string
}

export async function issueApiKey(partnerName: string, db: Db = liveDb): Promise<IssuedKey> {
  const name = partnerName.trim()
  if (!name || name.length > 100) throw new Error('partner name must be 1-100 characters')
  const keyPrefix = randomBytes(6).toString('hex')
  const apiKey = `tpk_${keyPrefix}_${randomBytes(32).toString('base64url')}`
  const [row] = await db
    .insert(partnerApiKeys)
    .values({ partnerName: name, keyPrefix, keyHash: sha256(apiKey).toString('hex') })
    .returning()
  return { keyId: row!.id, partnerName: row!.partnerName, keyPrefix, apiKey }
}

/** The partner a key belongs to, or null for a malformed, unknown or revoked key. */
export async function verifyApiKey(apiKey: string | null | undefined, db: Db = liveDb): Promise<Partner | null> {
  const m = apiKey ? KEY_RE.exec(apiKey) : null
  if (!m) return null
  const [row] = await db
    .select()
    .from(partnerApiKeys)
    .where(and(eq(partnerApiKeys.keyPrefix, m[1]!), isNull(partnerApiKeys.revokedAt)))
    .limit(1)
  if (!row) return null
  const ok = timingSafeEqual(sha256(apiKey!), Buffer.from(row.keyHash, 'hex'))
  return ok ? { keyId: row.id, partnerName: row.partnerName, keyPrefix: row.keyPrefix } : null
}

export async function revokeApiKey(keyPrefix: string, db: Db = liveDb): Promise<boolean> {
  const rows = await db
    .update(partnerApiKeys)
    .set({ revokedAt: new Date() })
    .where(and(eq(partnerApiKeys.keyPrefix, keyPrefix), isNull(partnerApiKeys.revokedAt)))
    .returning({ id: partnerApiKeys.id })
  return rows.length === 1
}
