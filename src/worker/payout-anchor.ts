/**
 * PAYOUT STATUS ANCHORING (Phase 2) — puts each requested payout status change
 * on the ledger, then applies it.
 *
 * Same discipline as settle.ts, scaled down to a tx that moves no USDC:
 *
 *     build + sign + hash          (nothing sent)
 *       → markChangeSubmitted      (tx_hash + signed_xdr in the DB FIRST)
 *       → submit
 *       → poll until seen or the timebounds pass
 *       → confirmPayoutChange      (change confirmed + instruction moved, one DB tx)
 *
 * A change already `submitted` (worker restarted mid-flight) is RESUMED with
 * its old XDR, never rebuilt. A rebuild here would not lose money, but it would
 * put two status records on the ledger for one change, which is exactly the
 * kind of evidence a reviewer should never have to explain.
 *
 * Changes are processed one at a time under their own advisory lock, keyed on
 * the payout account: that account's sequence is shared by every status tx.
 */
import { createHash } from 'node:crypto'
import { db as liveDb } from '@/src/db/client'
import type { Db } from '@/src/db/client'
import {
  confirmPayoutChange,
  failPayoutChange,
  listOpenPayoutChanges,
  markChangeSubmitted,
} from '@/src/domain/payout-changes'
import type { PayoutStatusChange } from '@/src/domain/payout-changes'
import { SettlementValidationError } from '@/src/stellar/errors'
import type { BuildStatusTxParams, BuiltStatusTx } from '@/src/stellar/payout-status'
import { BAD_SEQ_POLL_WINDOW_MS, TIMEBOUNDS_SEC } from './config'
import { createAdvisoryLock } from './lock'
import type { SettlementLock } from './lock'
import { silentLogger } from './log'
import type { Logger } from './log'
import { liveStellarPort } from './ports'
import type { PollOptions, PollResult, SubmitResult } from './ports'

export interface PayoutAnchorPort {
  buildStatusTx(params: BuildStatusTxParams): Promise<BuiltStatusTx>
  submitSignedXdr(signedXdr: string): Promise<SubmitResult>
  pollTransaction(txHash: string, deadlineMs: number, opts?: PollOptions): Promise<PollResult>
  deadlineMsFromXdr(signedXdr: string): Promise<number | null>
}

/** Loaded lazily: importing it reads CORRIDOR_PAYOUT_SECRET. */
let payoutModule: Promise<typeof import('@/src/stellar/payout-status')> | null = null
const payoutTx = () => (payoutModule ??= import('@/src/stellar/payout-status'))

export const livePayoutAnchorPort: PayoutAnchorPort = {
  async buildStatusTx(params) {
    return (await payoutTx()).buildPayoutStatusTx(params)
  },
  submitSignedXdr: (xdr) => liveStellarPort.submitSignedXdr(xdr),
  pollTransaction: (hash, deadline, opts) => liveStellarPort.pollTransaction(hash, deadline, opts),
  deadlineMsFromXdr: (xdr) => liveStellarPort.deadlineMsFromXdr(xdr),
}

/** A key of its own, so a status tx never waits on (or blocks) a settlement. */
export const PAYOUT_LOCK_KEY: [number, number] = [
  createHash('sha256').update('transpay:payout-status').digest().readInt32BE(0),
  0,
]

export type AnchorOutcomeKind = 'confirmed' | 'failed' | 'pending'

export interface AnchorOutcome {
  kind: AnchorOutcomeKind
  changeId: string
  referenceId: string
  memo: string
  txHash: string | null
  ledgerSeq: number | null
  reason: string
}

export interface AnchorDeps {
  db?: Db
  port?: PayoutAnchorPort
  lock?: SettlementLock
  logger?: Logger
  signal?: AbortSignal
  now?: () => number
  limit?: number
  referenceLike?: string
}

interface Ctx {
  db: Db
  port: PayoutAnchorPort
  logger: Logger
  signal?: AbortSignal
  now: () => number
}

/** One pass over every open change, strictly one at a time. */
export async function anchorPayoutChanges(deps: AnchorDeps = {}): Promise<AnchorOutcome[]> {
  const ctx: Ctx = {
    db: deps.db ?? liveDb,
    port: deps.port ?? livePayoutAnchorPort,
    logger: deps.logger ?? silentLogger,
    signal: deps.signal,
    now: deps.now ?? Date.now,
  }
  const open = await listOpenPayoutChanges({ db: ctx.db, limit: deps.limit, referenceLike: deps.referenceLike })
  if (open.length === 0) return []

  const lock = deps.lock ?? createAdvisoryLock({ db: deps.db, key: PAYOUT_LOCK_KEY })
  const handle = await lock.acquire()
  if (!handle) {
    ctx.logger.info('payout_anchor.lock_unavailable', { lock: lock.describe() })
    return []
  }

  const outcomes: AnchorOutcome[] = []
  try {
    for (const { change, referenceId } of open) {
      if (ctx.signal?.aborted) break
      // The await inside the loop is deliberate: the payout account's sequence is shared.
      try {
        outcomes.push(await anchorOne(ctx, change, referenceId))
      } catch (err) {
        ctx.logger.error('payout_anchor.threw', { changeId: change.id, referenceId, err })
        outcomes.push(result('pending', change, referenceId, 'unexpected_error', { txHash: change.txHash }))
      }
    }
  } finally {
    await handle.release()
  }
  return outcomes
}

function result(
  kind: AnchorOutcomeKind,
  change: PayoutStatusChange,
  referenceId: string,
  reason: string,
  extra: { txHash?: string | null; ledgerSeq?: number | null } = {},
): AnchorOutcome {
  return {
    kind,
    changeId: change.id,
    referenceId,
    memo: change.memo,
    txHash: extra.txHash ?? null,
    ledgerSeq: extra.ledgerSeq ?? null,
    reason,
  }
}

async function anchorOne(ctx: Ctx, change: PayoutStatusChange, referenceId: string): Promise<AnchorOutcome> {
  if (change.state === 'submitted') return resume(ctx, change, referenceId)

  // ── 1. build + sign + hash. Nothing has left the process.
  let built: BuiltStatusTx
  try {
    built = await ctx.port.buildStatusTx({ memo: change.memo })
  } catch (err) {
    if (err instanceof SettlementValidationError) {
      await failPayoutChange(ctx.db, change.id, 'build_validation_failed')
      return result('failed', change, referenceId, 'build_validation_failed')
    }
    ctx.logger.warn('payout_anchor.build_failed', { changeId: change.id, referenceId, err })
    return result('pending', change, referenceId, 'build_failed')
  }

  // ── 2. The DB knows the hash before Horizon does.
  const claimed = await markChangeSubmitted(ctx.db, change.id, {
    txHash: built.txHash,
    signedXdr: built.signedXdr,
    sourceAccount: built.source,
  })
  if (!claimed) return result('pending', change, referenceId, 'state_changed_before_submit')

  // ── 3. Submit.
  const res = await ctx.port.submitSignedXdr(built.signedXdr)
  if (res.ok && typeof res.ledgerSeq === 'number') {
    return confirm(ctx, change, referenceId, built.txHash, res.ledgerSeq, res.rawResponse)
  }
  if (res.ok) return pollThenDecide(ctx, change, referenceId, built.txHash, built.deadlineMs, 'submit_ok_without_ledger')

  const kind = res.error?.kind ?? 'unknown'
  if (kind === 'tx_bad_seq') {
    // The sequence moved: maybe because THIS tx already landed. Look before concluding.
    const window = Math.min(built.deadlineMs, ctx.now() + BAD_SEQ_POLL_WINDOW_MS)
    return pollThenDecide(ctx, change, referenceId, built.txHash, window, 'tx_bad_seq', true)
  }
  if (res.error?.resolution === 'poll') {
    return pollThenDecide(ctx, change, referenceId, built.txHash, built.deadlineMs, `submit_${kind}`)
  }
  // Horizon rejected it outright ⇒ it never reaches a ledger.
  ctx.logger.warn('payout_anchor.submit_rejected', {
    changeId: change.id,
    referenceId,
    kind,
    resultCodes: res.error?.resultCodes ?? null,
  })
  await failPayoutChange(ctx.db, change.id, `submit_${kind}`)
  return result('failed', change, referenceId, `submit_${kind}`, { txHash: built.txHash })
}

/** A change left in `submitted`: resubmit the EXACT old XDR (idempotent), then poll. Never rebuild. */
async function resume(ctx: Ctx, change: PayoutStatusChange, referenceId: string): Promise<AnchorOutcome> {
  const txHash = change.txHash!
  const signedXdr = change.signedXdr!
  let deadlineMs: number | null = null
  try {
    deadlineMs = await ctx.port.deadlineMsFromXdr(signedXdr)
  } catch (err) {
    ctx.logger.warn('payout_anchor.deadline_parse_failed', { changeId: change.id, err })
  }
  deadlineMs ??= (change.submittedAt ?? change.createdAt).getTime() + TIMEBOUNDS_SEC * 1000

  const res = await ctx.port.submitSignedXdr(signedXdr)
  if (res.ok && typeof res.ledgerSeq === 'number') {
    return confirm(ctx, change, referenceId, txHash, res.ledgerSeq, res.rawResponse)
  }
  return pollThenDecide(ctx, change, referenceId, txHash, deadlineMs, 'resume')
}

async function pollThenDecide(
  ctx: Ctx,
  change: PayoutStatusChange,
  referenceId: string,
  txHash: string,
  deadlineMs: number,
  reasonPrefix: string,
  /** bad_seq: a short look-up window, and "not seen" is conclusive (the sequence already moved past it). */
  conclusiveWhenAbsent = false,
): Promise<AnchorOutcome> {
  const poll = await ctx.port.pollTransaction(txHash, deadlineMs, { signal: ctx.signal })
  if (poll.found) {
    if (poll.txSuccessful === false) {
      await failPayoutChange(ctx.db, change.id, 'tx_included_but_failed')
      return result('failed', change, referenceId, 'tx_included_but_failed', { txHash, ledgerSeq: poll.ledgerSeq ?? null })
    }
    return confirm(ctx, change, referenceId, txHash, poll.ledgerSeq ?? null, poll.rawResponse)
  }
  if (poll.reason === 'aborted') return result('pending', change, referenceId, 'poll_aborted', { txHash })
  if (!conclusiveWhenAbsent && ctx.now() < deadlineMs) {
    return result('pending', change, referenceId, `${reasonPrefix}:poll_inconclusive`, { txHash })
  }
  const reason = `${reasonPrefix}:not_on_ledger`
  await failPayoutChange(ctx.db, change.id, reason)
  return result('failed', change, referenceId, reason, { txHash })
}

async function confirm(
  ctx: Ctx,
  change: PayoutStatusChange,
  referenceId: string,
  txHash: string,
  ledgerSeq: number | null,
  raw: unknown,
): Promise<AnchorOutcome> {
  await confirmPayoutChange(ctx.db, change.id, ledgerSeq, raw)
  ctx.logger.info('payout_anchor.confirmed', { referenceId, memo: change.memo, to: change.toStatus, txHash, ledgerSeq })
  return result('confirmed', change, referenceId, 'ledger_confirmed', { txHash, ledgerSeq })
}
