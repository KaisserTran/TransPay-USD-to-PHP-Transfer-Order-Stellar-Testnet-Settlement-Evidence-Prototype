/** Phase 2: abandoned quotes are swept to `expired`, with an order_events row. */
import { and, eq } from 'drizzle-orm'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { db } from '@/src/db/client'
import { orderEvents } from '@/src/db/schema'
import { SWEEPER_ACTOR, expireStaleQuotes } from '@/src/domain/expiry'
import { confirmQuote, createOrder, getOrder } from '@/src/domain/orders'
import { QUOTE_TTL_SECONDS } from '@/src/domain/types'
import { P2_NOW, P2_REF_LIKE, cleanupPhase2Data, closeDb, ensureSchema } from './phase2-db'

const at = (secondsAfter: number) => new Date(P2_NOW.getTime() + secondsAfter * 1000)

beforeAll(async () => {
  await ensureSchema()
  await cleanupPhase2Data()
})
beforeEach(cleanupPhase2Data)
afterAll(async () => {
  await cleanupPhase2Data()
  await closeDb()
})

describe('expireStaleQuotes', () => {
  it('expires a quote past its TTL and leaves a live one alone', async () => {
    const stale = await createOrder({ usdAmount: '100', now: P2_NOW })
    const live = await createOrder({ usdAmount: '100', now: at(600) })

    const r = await expireStaleQuotes({ now: at(QUOTE_TTL_SECONDS + 1), referenceLike: P2_REF_LIKE })

    expect(r.expired).toEqual([stale.referenceId])
    expect((await getOrder(stale.id)).status).toBe('expired')
    expect((await getOrder(stale.id)).rejectReason).toBe('quote_expired')
    expect((await getOrder(live.id)).status).toBe('quoted')

    const events = await db
      .select()
      .from(orderEvents)
      .where(and(eq(orderEvents.orderId, stale.id), eq(orderEvents.toStatus, 'expired')))
    expect(events).toHaveLength(1)
    expect(events[0].actor).toBe(SWEEPER_ACTOR)
    expect(events[0].fromStatus).toBe('quoted')
  })

  it('never touches an order whose quote was confirmed in time', async () => {
    const order = await createOrder({ usdAmount: '50', now: P2_NOW })
    await confirmQuote(order.id, at(60))

    const r = await expireStaleQuotes({ now: at(QUOTE_TTL_SECONDS * 4), referenceLike: P2_REF_LIKE })

    expect(r.expired).toEqual([])
    expect((await getOrder(order.id)).status).toBe('confirmed')
  })

  it('is a no-op on a second pass', async () => {
    await createOrder({ usdAmount: '100', now: P2_NOW })
    const now = at(QUOTE_TTL_SECONDS + 1)
    expect((await expireStaleQuotes({ now, referenceLike: P2_REF_LIKE })).expired).toHaveLength(1)
    expect((await expireStaleQuotes({ now, referenceLike: P2_REF_LIKE })).expired).toHaveLength(0)
  })
})
