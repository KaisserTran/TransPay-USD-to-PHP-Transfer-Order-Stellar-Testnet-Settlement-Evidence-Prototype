/**
 * Phase 2 test namespace: YEAR 2097 for orders, `@phase2.test` for emails,
 * `test:` for rate-limit keys. No other test file touches these.
 *
 * Delete order: payout_instructions -> settlements -> transfer_orders, because
 * both child tables are ON DELETE RESTRICT.
 */
import { sql } from 'drizzle-orm'
import { db } from '@/src/db/client'
import { settlements } from '@/src/db/schema'
import { fromUnits, toUnits } from '@/src/domain/money'
import { addRecipient, confirmDeposit, confirmQuote, createOrder, getOrder, issueDepositReference } from '@/src/domain/orders'
import { transitionOrder } from '@/src/domain/state'
import { ensureSchema } from './db-setup'

export { ensureSchema }

export const P2_YEAR = '2097'
export const P2_REF_LIKE = `TP-PHP-${P2_YEAR}%`
const P2_REF_REGEX = `^TP-(PHP|VND)-${P2_YEAR}`
export const P2_NOW = new Date(`${P2_YEAR}-06-01T09:00:00.000Z`)
export const P2_EMAIL_DOMAIN = '@phase2-unit.test'

export const RECIPIENT = {
  fullName: 'Maria Santos',
  bankName: 'BDO Unibank',
  accountNumber: '00123456789',
  bankCode: 'BNORPHMM',
}

export async function cleanupPhase2Data(): Promise<void> {
  const inNs = `(SELECT id FROM transfer_orders WHERE reference_id ~ '${P2_REF_REGEX}')`
  await db.execute(
    sql.raw(`DELETE FROM payout_status_changes WHERE instruction_id IN (SELECT id FROM payout_instructions WHERE order_id IN ${inNs})`),
  )
  await db.execute(sql.raw(`DELETE FROM payout_instructions WHERE order_id IN ${inNs}`))
  await db.execute(sql.raw(`DELETE FROM settlements WHERE order_id IN ${inNs}`))
  await db.execute(sql.raw(`DELETE FROM transfer_orders WHERE reference_id ~ '${P2_REF_REGEX}'`))
  await db.execute(sql.raw(`DELETE FROM reference_counters WHERE to_char(day, 'YYYY') = '${P2_YEAR}'`))
  await db.execute(sql.raw(`DELETE FROM users WHERE email LIKE '%${P2_EMAIL_DOMAIN}'`))
  await db.execute(sql.raw(`DELETE FROM rate_limit_hits WHERE key LIKE 'test:%'`))
  await db.execute(sql.raw(`DELETE FROM partner_api_keys WHERE partner_name LIKE 'test:%'`))
}

export async function closeDb(): Promise<void> {
  const client = (db as unknown as { $client?: { end?: (opts?: unknown) => Promise<void> } }).$client
  await client?.end?.({ timeout: 5 })
}

/** Drive an order to settlement_ready along the real domain path. */
export async function orderReadyToSettle(usdAmount = '100', now: Date = P2_NOW) {
  const order = await createOrder({ usdAmount, now })
  await confirmQuote(order.id, now)
  await addRecipient(order.id, RECIPIENT)
  const { depositReference } = await issueDepositReference(order.id)
  await confirmDeposit(order.id, { depositReference, usdAmount })
  return getOrder(order.id)
}

let hashSeq = 0

/**
 * Forge a settled order: what the worker leaves behind after Horizon confirms.
 * `leg` overrides let a test plant a mismatched amount or memo, which the real
 * worker would never write; that is exactly what the payout guard must catch.
 */
export async function settledOrder(
  usdAmount = '100',
  leg: { amount?: string; memo?: string; status?: 'submitted' | 'confirmed' } = {},
) {
  const order = await orderReadyToSettle(usdAmount)
  const netUsd = fromUnits(toUnits(order.usdAmount, 7) - toUnits(order.feeUsd as string, 7), 7)
  hashSeq += 1
  const txHash = `${P2_YEAR}${String(Date.now())}${String(hashSeq).padStart(6, '0')}`.padEnd(64, 'a')

  await db.transaction(async (tx) => {
    await transitionOrder(tx, { orderId: order.id, from: 'settlement_ready', to: 'settling', actor: 'test' })
    await tx.insert(settlements).values({
      orderId: order.id,
      txHash,
      signedXdr: 'AAAA-test',
      status: leg.status ?? 'confirmed',
      sourceAccount: 'GTESTSOURCE',
      destinationAccount: 'GTESTDEST',
      assetCode: 'USDC',
      assetIssuer: 'GTESTISSUER',
      amount: leg.amount ?? netUsd,
      memo: leg.memo ?? order.referenceId,
      confirmedAt: leg.status === 'submitted' ? null : new Date(),
    })
    if ((leg.status ?? 'confirmed') === 'confirmed') {
      await transitionOrder(tx, { orderId: order.id, from: 'settling', to: 'settled', actor: 'test', externalRef: txHash })
    }
  })
  return getOrder(order.id)
}
