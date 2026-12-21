/**
 * QUOTE EXPIRY SWEEPER (Phase 2).
 *
 * Phase 1 only expired a quote when the sender tried to confirm it late, so an
 * abandoned quote stayed `quoted` forever and looked pending. This pass moves
 * every quote past `quote_expires_at` to `expired`, through transitionOrder,
 * so each one still writes its order_events row.
 *
 * Only `quoted` is swept: once the sender confirmed, the rate is locked and
 * the order is no longer waiting on the quote.
 */
import { and, asc, eq, like, lte } from 'drizzle-orm'
import { db as liveDb } from '@/src/db/client'
import type { Db } from '@/src/db/client'
import { transferOrders } from '@/src/db/schema'
import { InvalidTransitionError } from '@/src/domain/errors'
import { isQuoteExpired } from '@/src/domain/quote'
import { transitionOrder } from '@/src/domain/state'

export const SWEEPER_ACTOR = 'worker:quote-sweeper'

export interface SweepResult {
  expired: string[]
  /** Lost the race to a confirm that landed first: left alone. */
  skipped: string[]
}

export async function expireStaleQuotes(
  opts: { now?: Date; limit?: number; db?: Db; /** SQL LIKE on reference_id, tests only. */ referenceLike?: string } = {},
): Promise<SweepResult> {
  const db = opts.db ?? liveDb
  const now = opts.now ?? new Date()

  const candidates = await db
    .select({ id: transferOrders.id })
    .from(transferOrders)
    .where(
      and(
        eq(transferOrders.status, 'quoted'),
        lte(transferOrders.quoteExpiresAt, now),
        opts.referenceLike ? like(transferOrders.referenceId, opts.referenceLike) : undefined,
      ),
    )
    .orderBy(asc(transferOrders.quoteExpiresAt))
    .limit(opts.limit ?? 100)

  const result: SweepResult = { expired: [], skipped: [] }

  for (const { id } of candidates) {
    try {
      const referenceId = await db.transaction(async (tx) => {
        const [order] = await tx.select().from(transferOrders).where(eq(transferOrders.id, id)).limit(1).for('update')
        // Re-check under the lock: a confirm may have landed after the scan.
        if (!order || order.status !== 'quoted' || !isQuoteExpired(order, now)) return null
        await transitionOrder(tx, {
          orderId: id,
          from: 'quoted',
          to: 'expired',
          actor: SWEEPER_ACTOR,
          externalRef: order.referenceId,
          detail: { quoteExpiresAt: order.quoteExpiresAt?.toISOString() ?? null, sweptAt: now.toISOString() },
          rejectReason: 'quote_expired',
        })
        return order.referenceId
      })
      if (referenceId) result.expired.push(referenceId)
      else result.skipped.push(id)
    } catch (err) {
      if (err instanceof InvalidTransitionError) {
        result.skipped.push(id)
        continue
      }
      throw err
    }
  }

  return result
}
