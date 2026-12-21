/**
 * LEDGER CHECK (Phase 2, D2 + D3) — read an order's transactions back from
 * Horizon and compare them with what our database says.
 *
 * One function, used by the public tracking page AND the partner API, so the
 * two can never disagree about whether an order is consistent.
 *
 * Read-only: two GETs per transaction, nothing is signed or submitted. It does
 * NOT import `src/stellar/config` (which throws without the full Stellar env),
 * so the web app can use it with only STELLAR_HORIZON_URL, or the testnet
 * default.
 *
 * What is compared:
 *   settlement tx  found, successful, memo = reference ID, one payment of
 *                  amount = order net USD = stored leg amount, asset and
 *                  destination = the stored leg's
 *   status txs     each confirmed payout status change: found, successful,
 *                  memo = the stored memo, source = the stored source account
 */
import { fromUnits, toUnits } from '@/src/domain/money'
import { STELLAR_DECIMALS } from '@/src/domain/types'

export const LEDGER_MISMATCHES = [
  'tx_not_found',
  'tx_failed',
  'memo_mismatch',
  'amount_mismatch',
  'asset_mismatch',
  'destination_mismatch',
  'status_tx_mismatch',
] as const
export type LedgerMismatch = (typeof LEDGER_MISMATCHES)[number]

export interface StatusTxCheck {
  memo: string
  txHash: string
  found: boolean
  memoOnLedger: string | null
  matches: boolean
}

export interface LedgerCheck {
  /** False when there is no settlement yet, or Horizon could not be read. */
  checked: boolean
  /** True only when checked and there is no mismatch. */
  consistent: boolean
  txSuccessful: boolean | null
  memoOnLedger: string | null
  amountOnLedger: string | null
  ledgerSeq: number | null
  closedAt: string | null
  mismatches: LedgerMismatch[]
  statusTxs: StatusTxCheck[]
  /** Why `checked` is false, when it is. */
  note: 'no_settlement' | 'horizon_unreachable' | null
  checkedAt: string
}

export interface CheckInput {
  referenceId: string
  /** usd_amount - fee_usd, what should have been sent. */
  netUsd: string | null
  leg: {
    txHash: string
    amount: string
    assetCode: string
    assetIssuer: string
    destinationAccount: string
  } | null
  /** Confirmed payout status changes. */
  statusTxs: { memo: string; txHash: string; sourceAccount: string | null }[]
}

type Json = Record<string, unknown>

/** The two Horizon reads the check needs. Injected so tests never touch the network. */
export interface HorizonReader {
  /** The transaction, or null on 404. Throws on any other failure. */
  transaction(txHash: string): Promise<Json | null>
  operations(txHash: string): Promise<Json[]>
}

const DEFAULT_HORIZON_URL = 'https://horizon-testnet.stellar.org'

export function liveHorizonReader(
  baseUrl = process.env.STELLAR_HORIZON_URL?.trim() || DEFAULT_HORIZON_URL,
  timeoutMs = 6000,
): HorizonReader {
  const base = baseUrl.replace(/\/+$/, '')
  if (!/^https:\/\//.test(base)) throw new Error(`STELLAR_HORIZON_URL must be https, got "${base}"`)
  const get = async (path: string): Promise<Json | null> => {
    const res = await fetch(`${base}${path}`, {
      headers: { accept: 'application/json' },
      signal: AbortSignal.timeout(timeoutMs),
      cache: 'no-store',
    })
    if (res.status === 404) return null
    if (!res.ok) throw new Error(`Horizon ${res.status} on ${path}`)
    return (await res.json()) as Json
  }
  return {
    transaction: (h) => get(`/transactions/${h}`),
    async operations(h) {
      const page = await get(`/transactions/${h}/operations?limit=20`)
      return ((page?._embedded as { records?: Json[] } | undefined)?.records ?? []) as Json[]
    },
  }
}

const HASH_RE = /^[0-9a-f]{64}$/

function sameAmount(a: string | null, b: string | null): boolean {
  if (a === null || b === null) return false
  try {
    return toUnits(a, STELLAR_DECIMALS) === toUnits(b, STELLAR_DECIMALS)
  } catch {
    return false
  }
}

export async function checkAgainstLedger(input: CheckInput, reader: HorizonReader, now = new Date()): Promise<LedgerCheck> {
  const base: LedgerCheck = {
    checked: false,
    consistent: false,
    txSuccessful: null,
    memoOnLedger: null,
    amountOnLedger: null,
    ledgerSeq: null,
    closedAt: null,
    mismatches: [],
    statusTxs: [],
    note: null,
    checkedAt: now.toISOString(),
  }
  if (!input.leg) return { ...base, note: 'no_settlement' }

  const mismatches = new Set<LedgerMismatch>()
  try {
    const leg = input.leg
    const tx = HASH_RE.test(leg.txHash) ? await reader.transaction(leg.txHash) : null
    if (!tx) {
      mismatches.add('tx_not_found')
    } else {
      base.txSuccessful = tx.successful !== false
      base.memoOnLedger = typeof tx.memo === 'string' ? tx.memo : null
      base.ledgerSeq = typeof tx.ledger === 'number' ? tx.ledger : null
      base.closedAt = typeof tx.created_at === 'string' ? tx.created_at : null
      if (!base.txSuccessful) mismatches.add('tx_failed')
      if (tx.memo_type !== 'text' || base.memoOnLedger !== input.referenceId) mismatches.add('memo_mismatch')

      const payments = (await reader.operations(leg.txHash)).filter((op) => op.type === 'payment')
      const pay = payments.length === 1 ? payments[0]! : null
      const amount = typeof pay?.amount === 'string' ? pay.amount : null
      base.amountOnLedger = amount === null ? null : fromUnits(toUnits(amount, STELLAR_DECIMALS), STELLAR_DECIMALS)
      if (!pay || !sameAmount(amount, leg.amount) || !sameAmount(amount, input.netUsd)) mismatches.add('amount_mismatch')
      if (!pay || pay.asset_code !== leg.assetCode || pay.asset_issuer !== leg.assetIssuer) mismatches.add('asset_mismatch')
      if (!pay || pay.to !== leg.destinationAccount) mismatches.add('destination_mismatch')
    }

    for (const s of input.statusTxs) {
      const stx = HASH_RE.test(s.txHash) ? await reader.transaction(s.txHash) : null
      const memoOnLedger = stx && typeof stx.memo === 'string' ? stx.memo : null
      const matches =
        Boolean(stx) &&
        stx!.successful !== false &&
        memoOnLedger === s.memo &&
        (s.sourceAccount === null || stx!.source_account === s.sourceAccount)
      if (!matches) mismatches.add('status_tx_mismatch')
      base.statusTxs.push({ memo: s.memo, txHash: s.txHash, found: Boolean(stx), memoOnLedger, matches })
    }
  } catch {
    // Timeout, 5xx, bad JSON: no conclusion. Never report "inconsistent" for a network problem.
    return { ...base, statusTxs: [], mismatches: [], note: 'horizon_unreachable' }
  }

  const list = LEDGER_MISMATCHES.filter((m) => mismatches.has(m))
  return { ...base, checked: true, consistent: list.length === 0, mismatches: list }
}
