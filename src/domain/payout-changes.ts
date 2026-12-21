/**
 * PAYOUT STATUS CHANGES (Phase 2, D1).
 *
 * An operator asks for a move (`requestPayoutStatusChange`). The worker then
 * anchors it with one Testnet transaction (src/worker/payout-anchor.ts), and
 * only when the ledger confirms that transaction does the instruction's status
 * actually move (`confirmPayoutChange`). Until then the instruction keeps its
 * old status and the change is shown as pending.
 *
 * Legal moves come from PAYOUT_TRANSITIONS only. One change may be in flight
 * per instruction; the partial unique index `payout_status_changes_open_key`
 * is the real barrier, the app check only gives a readable error.
 */
import { and, asc, desc, eq, inArray, like, sql } from 'drizzle-orm'
import { db as liveDb } from '@/src/db/client'
import type { Db } from '@/src/db/client'
import { isUniqueViolation } from '@/src/db/repo/errors'
import { payoutInstructions, payoutStatusChanges } from '@/src/db/schema'
import { canMovePayout, payoutStatusMemo } from '@/src/domain/payout-types'
import type { PayoutStatus } from '@/src/domain/payout-types'

export type PayoutStatusChange = typeof payoutStatusChanges.$inferSelect

export type PayoutChangeErrorCode = 'instruction_not_found' | 'invalid_payout_transition' | 'change_in_flight'

export class PayoutChangeError extends Error {
  constructor(
    readonly code: PayoutChangeErrorCode,
    readonly detail: Record<string, unknown> = {},
  ) {
    super(`payout status change refused: ${code}`)
    this.name = 'PayoutChangeError'
  }
}

export interface RequestChangeInput {
  instructionId: string
  to: PayoutStatus
  /** `operator:<user id>`. */
  actor: string
  note?: string | null
}

export async function requestPayoutStatusChange(
  input: RequestChangeInput,
  db: Db = liveDb,
): Promise<PayoutStatusChange> {
  try {
    return await db.transaction(async (tx) => {
      const [instruction] = await tx
        .select()
        .from(payoutInstructions)
        .where(eq(payoutInstructions.id, input.instructionId))
        .limit(1)
        .for('update')
      if (!instruction) throw new PayoutChangeError('instruction_not_found')

      const [open] = await tx
        .select({ id: payoutStatusChanges.id })
        .from(payoutStatusChanges)
        .where(
          and(
            eq(payoutStatusChanges.instructionId, instruction.id),
            inArray(payoutStatusChanges.state, ['requested', 'submitted']),
          ),
        )
        .limit(1)
      if (open) throw new PayoutChangeError('change_in_flight')

      if (!canMovePayout(instruction.status, input.to)) {
        throw new PayoutChangeError('invalid_payout_transition', { from: instruction.status, to: input.to })
      }

      const [row] = await tx
        .insert(payoutStatusChanges)
        .values({
          instructionId: instruction.id,
          fromStatus: instruction.status,
          toStatus: input.to,
          memo: payoutStatusMemo(instruction.referenceId, input.to),
          actor: input.actor,
          note: input.note ?? null,
        })
        .returning()
      return row!
    })
  } catch (err) {
    if (isUniqueViolation(err, 'payout_status_changes_open_key')) throw new PayoutChangeError('change_in_flight')
    throw err
  }
}

export interface OpenChange {
  change: PayoutStatusChange
  referenceId: string
}

/** Changes the worker still has to anchor, oldest first. */
export async function listOpenPayoutChanges(
  opts: { db?: Db; limit?: number; referenceLike?: string } = {},
): Promise<OpenChange[]> {
  const db = opts.db ?? liveDb
  const open = inArray(payoutStatusChanges.state, ['requested', 'submitted'])
  const rows = await db
    .select({ change: payoutStatusChanges, referenceId: payoutInstructions.referenceId })
    .from(payoutStatusChanges)
    .innerJoin(payoutInstructions, eq(payoutInstructions.id, payoutStatusChanges.instructionId))
    .where(opts.referenceLike ? and(open, like(payoutInstructions.referenceId, opts.referenceLike)) : open)
    .orderBy(asc(payoutStatusChanges.createdAt))
    .limit(opts.limit ?? 20)
  return rows
}

/** requested -> submitted. Written BEFORE the submit. Returns false if someone else got there first. */
export async function markChangeSubmitted(
  db: Db,
  changeId: string,
  sent: { txHash: string; signedXdr: string; sourceAccount: string },
): Promise<boolean> {
  const rows = await db
    .update(payoutStatusChanges)
    .set({ ...sent, state: 'submitted', submittedAt: new Date() })
    .where(and(eq(payoutStatusChanges.id, changeId), eq(payoutStatusChanges.state, 'requested')))
    .returning({ id: payoutStatusChanges.id })
  return rows.length === 1
}

/**
 * The ledger confirmed the tx: mark the change confirmed and move the
 * instruction, in ONE DB transaction. They are one fact and must not commit apart.
 */
export async function confirmPayoutChange(
  db: Db,
  changeId: string,
  ledgerSeq: number | null,
  horizonResponse: unknown,
): Promise<void> {
  await db.transaction(async (tx) => {
    const [change] = await tx
      .update(payoutStatusChanges)
      .set({ state: 'confirmed', ledgerSeq, horizonResponse: horizonResponse ?? null, confirmedAt: new Date() })
      .where(and(eq(payoutStatusChanges.id, changeId), eq(payoutStatusChanges.state, 'submitted')))
      .returning()
    if (!change) throw new Error(`payout change ${changeId} is not in submitted state, refusing to confirm`)

    const moved = await tx
      .update(payoutInstructions)
      .set({ status: change.toStatus, updatedAt: new Date() })
      .where(
        and(eq(payoutInstructions.id, change.instructionId), eq(payoutInstructions.status, change.fromStatus)),
      )
      .returning({ id: payoutInstructions.id })
    // Only one change may be open per instruction, so the status cannot have
    // moved underneath us. If it did, something bypassed this module: fail loudly.
    if (moved.length !== 1) {
      throw new Error(
        `payout instruction ${change.instructionId} is no longer ${change.fromStatus}, cannot apply ${change.toStatus}`,
      )
    }
  })
}

/** The tx can never reach the ledger. The instruction keeps its status; the operator may ask again. */
export async function failPayoutChange(db: Db, changeId: string, reason: string): Promise<void> {
  await db
    .update(payoutStatusChanges)
    .set({ state: 'failed', failureReason: reason })
    .where(and(eq(payoutStatusChanges.id, changeId), inArray(payoutStatusChanges.state, ['requested', 'submitted'])))
}

/** Every change for one instruction, newest first, for the operator view and the tracking page. */
export async function listChangesForInstruction(db: Db, instructionId: string): Promise<PayoutStatusChange[]> {
  return db
    .select()
    .from(payoutStatusChanges)
    .where(eq(payoutStatusChanges.instructionId, instructionId))
    .orderBy(desc(payoutStatusChanges.createdAt), desc(sql`${payoutStatusChanges.id}`))
}
