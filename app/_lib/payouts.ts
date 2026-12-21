/**
 * SERVER-ONLY. Builds the operator's payout list and the public tracking view.
 * Every payload lists its fields by hand, never spreads a row.
 */
import { desc, eq, inArray } from 'drizzle-orm'
import { db } from '@/src/db/client'
import { depositReferences, payoutInstructions, payoutStatusChanges, settlements, transferOrders } from '@/src/db/schema'
import type { PayoutStatusChange } from '@/src/domain/payout-changes'
import { PAYOUT_TRANSITIONS } from '@/src/domain/payout-types'
import { fromUnits, toUnits } from '@/src/domain/money'
import { REFERENCE_ID_PATTERN, STELLAR_DECIMALS } from '@/src/domain/types'
import { checkAgainstLedger } from '@/src/verify/ledger-check'
import type { HorizonReader } from '@/src/verify/ledger-check'
import { stellarExpertTxUrl } from './orders'
import type { OperatorPayout, PayoutChangeView, TrackingView } from './types'

type Instruction = typeof payoutInstructions.$inferSelect

const iso = (d: Date | null | undefined): string | null => (d ? d.toISOString() : null)

function changeView(c: PayoutStatusChange): PayoutChangeView {
  return {
    fromStatus: c.fromStatus,
    toStatus: c.toStatus,
    state: c.state,
    memo: c.memo,
    txHash: c.txHash,
    explorerUrl: c.txHash && c.state !== 'failed' ? stellarExpertTxUrl(c.txHash) : null,
    ledgerSeq: c.ledgerSeq,
    failureReason: c.failureReason,
    createdAt: c.createdAt.toISOString(),
    confirmedAt: iso(c.confirmedAt),
  }
}

async function changesByInstruction(ids: string[]): Promise<Map<string, PayoutStatusChange[]>> {
  const byId = new Map<string, PayoutStatusChange[]>()
  if (ids.length === 0) return byId
  const rows = await db
    .select()
    .from(payoutStatusChanges)
    .where(inArray(payoutStatusChanges.instructionId, ids))
    .orderBy(desc(payoutStatusChanges.createdAt))
  for (const r of rows) byId.set(r.instructionId, [...(byId.get(r.instructionId) ?? []), r])
  return byId
}

function operatorView(ins: Instruction, txHash: string, changes: PayoutStatusChange[]): OperatorPayout {
  const open = changes.find((c) => c.state === 'requested' || c.state === 'submitted')
  return {
    id: ins.id,
    referenceId: ins.referenceId,
    status: ins.status,
    phpAmount: ins.phpAmount,
    settledUsd: ins.settledUsd,
    lockedFxRate: ins.lockedFxRate,
    recipientName: ins.recipientName,
    recipientBankName: ins.recipientBankName,
    recipientAccountMasked: ins.recipientAccountMasked,
    settlementTxHash: txHash,
    settlementExplorerUrl: stellarExpertTxUrl(txHash),
    nextStatuses: open ? [] : [...PAYOUT_TRANSITIONS[ins.status]],
    pending: open ? changeView(open) : null,
    history: changes.map(changeView),
    createdAt: ins.createdAt.toISOString(),
    updatedAt: ins.updatedAt.toISOString(),
  }
}

const instructionsWithTx = () =>
  db
    .select({ ins: payoutInstructions, txHash: settlements.txHash })
    .from(payoutInstructions)
    .innerJoin(settlements, eq(settlements.id, payoutInstructions.settlementId))

/** Newest first. A prototype-sized list; paging comes when there is a reason for it. */
export async function listOperatorPayouts(limit = 200): Promise<OperatorPayout[]> {
  const rows = await instructionsWithTx().orderBy(desc(payoutInstructions.createdAt)).limit(limit)
  const changes = await changesByInstruction(rows.map((r) => r.ins.id))
  return rows.map((r) => operatorView(r.ins, r.txHash, changes.get(r.ins.id) ?? []))
}

export async function getOperatorPayout(id: string): Promise<OperatorPayout | null> {
  const [row] = await instructionsWithTx().where(eq(payoutInstructions.id, id)).limit(1)
  if (!row) return null
  const changes = await changesByInstruction([row.ins.id])
  return operatorView(row.ins, row.txHash, changes.get(row.ins.id) ?? [])
}

/**
 * PUBLIC TRACKING by reference ID (SOW 2, D2).
 *
 * This is a deliberate exception to the rule in orders.ts that orders are only
 * looked up by access token. Reference IDs are sequential, so anyone can open
 * any order's tracking page. That is acceptable ONLY because this view carries
 * what the ledger already makes public (amount, memo, tx hash, time) plus the
 * quote and the payout status. No recipient name, bank or account, no access
 * token, no sender identity. Keep it that way when adding fields.
 */
export async function getTrackingView(
  referenceId: string,
  /** Pass one to also read the order back from the ledger (week 3). */
  reader?: HorizonReader,
): Promise<TrackingView | null> {
  if (!REFERENCE_ID_PATTERN.test(referenceId)) return null
  const [order] = await db.select().from(transferOrders).where(eq(transferOrders.referenceId, referenceId)).limit(1)
  if (!order) return null

  const [deposit] = await db
    .select()
    .from(depositReferences)
    .where(eq(depositReferences.orderId, order.id))
    .limit(1)
  // The live leg if there is one, otherwise the most recent failed one.
  const legs = await db
    .select()
    .from(settlements)
    .where(eq(settlements.orderId, order.id))
    .orderBy(desc(settlements.submittedAt))
  const shown = legs.find((l) => l.status !== 'failed') ?? legs[0]
  const [ins] = await db.select().from(payoutInstructions).where(eq(payoutInstructions.orderId, order.id)).limit(1)
  const changes = ins ? ((await changesByInstruction([ins.id])).get(ins.id) ?? []) : []
  const open = changes.find((c) => c.state === 'requested' || c.state === 'submitted')

  const netUsd = order.feeUsd
    ? fromUnits(toUnits(order.usdAmount, STELLAR_DECIMALS) - toUnits(order.feeUsd, STELLAR_DECIMALS), STELLAR_DECIMALS)
    : null

  // Only a ledger-confirmed leg is compared: one still in flight has nothing to check yet.
  const confirmedLeg = shown?.status === 'confirmed' ? shown : null
  const ledgerCheck = reader
    ? await checkAgainstLedger(
        {
          referenceId: order.referenceId,
          netUsd,
          leg: confirmedLeg,
          statusTxs: changes
            .filter((c) => c.state === 'confirmed' && c.txHash)
            .map((c) => ({ memo: c.memo, txHash: c.txHash!, sourceAccount: c.sourceAccount })),
        },
        reader,
      )
    : null

  return {
    referenceId: order.referenceId,
    status: order.status,
    rejectReason: order.rejectReason,
    quote: {
      usdAmount: order.usdAmount,
      feeUsd: order.feeUsd,
      netUsd,
      fxRate: order.fxRate,
      phpEstimate: order.phpEstimate,
      quotedAt: iso(order.quotedAt),
      quoteExpiresAt: iso(order.quoteExpiresAt),
    },
    deposit: deposit ? { depositReference: deposit.depositReference, confirmedAt: iso(deposit.confirmedAt) } : null,
    settlement: shown
      ? {
          txHash: shown.txHash,
          status: shown.status,
          memo: shown.memo,
          amount: shown.amount,
          assetCode: shown.assetCode,
          ledgerSeq: shown.ledgerSeq,
          confirmedAt: iso(shown.confirmedAt),
          explorerUrl: stellarExpertTxUrl(shown.txHash),
        }
      : null,
    payout: ins
      ? {
          status: ins.status,
          phpAmount: ins.phpAmount,
          updatedAt: ins.updatedAt.toISOString(),
          pending: open ? changeView(open) : null,
          history: changes.map(changeView),
        }
      : null,
    ledgerCheck,
    createdAt: order.createdAt.toISOString(),
  }
}
