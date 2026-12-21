/**
 * SIMULATED PHP PAYOUT INSTRUCTIONS (Phase 2, D1).
 *
 * Rule: one ledger-confirmed settlement creates exactly one instruction.
 *
 * Refused, with a reason, when:
 *   - the order is not `settled` or its live leg is not `confirmed`
 *   - an instruction already exists for the order or the settlement
 *   - the leg's memo is not the order's reference ID
 *   - the leg's amount is not the order's net USD
 *
 * The two unique indexes on payout_instructions are the final barrier, so two
 * callers racing on one order still produce one row.
 */
import { and, asc, eq, isNull, like, ne, sql } from 'drizzle-orm'
import { db as liveDb } from '@/src/db/client'
import type { Db } from '@/src/db/client'
import { isUniqueViolation } from '@/src/db/repo/errors'
import { payoutInstructions, recipients, settlements, transferOrders } from '@/src/db/schema'
import { fromUnits, toUnits } from '@/src/domain/money'
import type { PayoutRejectReason } from '@/src/domain/payout-types'
import { STELLAR_DECIMALS } from '@/src/domain/types'

export type PayoutInstruction = typeof payoutInstructions.$inferSelect

export const PAYOUT_ACTOR = 'worker:payout'

export class PayoutRejectedError extends Error {
  constructor(
    readonly reason: PayoutRejectReason,
    readonly referenceId: string | null,
    readonly detail: Record<string, unknown> = {},
  ) {
    super(`payout instruction refused for ${referenceId ?? 'unknown order'}: ${reason}`)
    this.name = 'PayoutRejectedError'
  }
}

/** Keeps the last 4 characters. ASCII only so it is safe in any export. */
export function maskAccountNumber(accountNumber: string): string {
  const tail = accountNumber.slice(-4)
  return accountNumber.length <= 4 ? tail : `****${tail}`
}

export async function createPayoutInstruction(orderId: string, db: Db = liveDb): Promise<PayoutInstruction> {
  try {
    return await db.transaction(async (tx) => {
      const [order] = await tx
        .select()
        .from(transferOrders)
        .where(eq(transferOrders.id, orderId))
        .limit(1)
        .for('update')
      if (!order) throw new PayoutRejectedError('settlement_not_confirmed', null, { reason: 'order not found' })

      const ref = order.referenceId

      if (order.status !== 'settled') {
        throw new PayoutRejectedError('settlement_not_confirmed', ref, { orderStatus: order.status })
      }

      const [leg] = await tx
        .select()
        .from(settlements)
        .where(and(eq(settlements.orderId, orderId), ne(settlements.status, 'failed')))
        .limit(1)
      if (!leg || leg.status !== 'confirmed') {
        throw new PayoutRejectedError('settlement_not_confirmed', ref, { settlementStatus: leg?.status ?? null })
      }

      const [existing] = await tx
        .select({ id: payoutInstructions.id })
        .from(payoutInstructions)
        .where(eq(payoutInstructions.orderId, orderId))
        .limit(1)
      if (existing) throw new PayoutRejectedError('duplicate_instruction', ref)

      if (leg.memo !== ref) {
        throw new PayoutRejectedError('mismatched_memo', ref, { memo: leg.memo })
      }

      if (!order.feeUsd || !order.phpEstimate || !order.fxRate) {
        // A settled order always carries its quote. Fail loudly rather than guess.
        throw new Error(`settled order ${ref} has no quote figures`)
      }
      const netUnits = toUnits(order.usdAmount, STELLAR_DECIMALS) - toUnits(order.feeUsd, STELLAR_DECIMALS)
      if (toUnits(leg.amount, STELLAR_DECIMALS) !== netUnits) {
        throw new PayoutRejectedError('mismatched_amount', ref, {
          settledUsd: leg.amount,
          expectedUsd: fromUnits(netUnits, STELLAR_DECIMALS),
        })
      }

      const [recipient] = await tx.select().from(recipients).where(eq(recipients.orderId, orderId)).limit(1)
      if (!recipient) throw new Error(`settled order ${ref} has no recipient`)

      const [row] = await tx
        .insert(payoutInstructions)
        .values({
          orderId,
          settlementId: leg.id,
          referenceId: ref,
          phpAmount: order.phpEstimate,
          lockedFxRate: order.fxRate,
          settledUsd: leg.amount,
          recipientName: recipient.fullName,
          recipientBankName: recipient.bankName,
          recipientBankCode: recipient.bankCode,
          recipientAccountMasked: maskAccountNumber(recipient.accountNumber),
        })
        .returning()
      return row
    })
  } catch (e) {
    if (isUniqueViolation(e) && String((e as { constraint_name?: string }).constraint_name).startsWith('payout_instructions_')) {
      const [o] = await db
        .select({ ref: transferOrders.referenceId })
        .from(transferOrders)
        .where(eq(transferOrders.id, orderId))
        .limit(1)
      throw new PayoutRejectedError('duplicate_instruction', o?.ref ?? null)
    }
    throw e
  }
}

/** Settled orders with a confirmed leg and no instruction yet, oldest first. */
export async function listOrdersAwaitingPayout(
  opts: { limit?: number; db?: Db; /** SQL LIKE on reference_id, tests only. */ referenceLike?: string } = {},
): Promise<{ id: string; referenceId: string }[]> {
  const db = opts.db ?? liveDb
  return db
    .select({ id: transferOrders.id, referenceId: transferOrders.referenceId })
    .from(transferOrders)
    .innerJoin(
      settlements,
      and(eq(settlements.orderId, transferOrders.id), eq(settlements.status, 'confirmed')),
    )
    .leftJoin(payoutInstructions, eq(payoutInstructions.orderId, transferOrders.id))
    .where(
      and(
        eq(transferOrders.status, 'settled'),
        isNull(payoutInstructions.id),
        opts.referenceLike ? like(transferOrders.referenceId, opts.referenceLike) : undefined,
      ),
    )
    .orderBy(asc(settlements.confirmedAt), sql`${transferOrders.id}`)
    .limit(opts.limit ?? 50)
}

export interface PayoutPassResult {
  created: string[]
  rejected: { referenceId: string; reason: PayoutRejectReason }[]
}

/** One pass for the worker: create every missing instruction, one at a time. */
export async function createMissingPayoutInstructions(
  opts: { limit?: number; db?: Db; referenceLike?: string } = {},
): Promise<PayoutPassResult> {
  const db = opts.db ?? liveDb
  const result: PayoutPassResult = { created: [], rejected: [] }
  for (const o of await listOrdersAwaitingPayout({ limit: opts.limit, db, referenceLike: opts.referenceLike })) {
    try {
      const row = await createPayoutInstruction(o.id, db)
      result.created.push(row.referenceId)
    } catch (err) {
      if (err instanceof PayoutRejectedError) {
        result.rejected.push({ referenceId: o.referenceId, reason: err.reason })
        continue
      }
      throw err
    }
  }
  return result
}
