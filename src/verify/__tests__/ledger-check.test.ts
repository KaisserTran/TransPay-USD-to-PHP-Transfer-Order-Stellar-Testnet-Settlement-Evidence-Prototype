/**
 * The ledger check against a fake Horizon. No network, no DB.
 */
import { describe, expect, it } from 'vitest'
import { checkAgainstLedger } from '@/src/verify/ledger-check'
import type { CheckInput, HorizonReader } from '@/src/verify/ledger-check'

const REF = 'TP-PHP-20261221-0001'
const H1 = 'a'.repeat(64)
const H2 = 'b'.repeat(64)
const TREASURY = 'GTREASURY'
const PAYOUT = 'GPAYOUT'
const ISSUER = 'GISSUER'

const input = (over: Partial<CheckInput> = {}): CheckInput => ({
  referenceId: REF,
  netUsd: '12.3750000',
  leg: { txHash: H1, amount: '12.3750000', assetCode: 'USDC', assetIssuer: ISSUER, destinationAccount: PAYOUT },
  statusTxs: [{ memo: `${REF} DISP`, txHash: H2, sourceAccount: PAYOUT }],
  ...over,
})

type Tx = Record<string, unknown>

function fakeHorizon(opts: { tx?: Partial<Tx> | null; op?: Partial<Tx>; extraOps?: Tx[]; status?: Partial<Tx> | null; fail?: boolean } = {}): HorizonReader {
  const settlement: Tx | null =
    opts.tx === null ? null : { memo: REF, memo_type: 'text', successful: true, ledger: 6357000, created_at: '2026-12-21T00:18:00Z', source_account: TREASURY, ...opts.tx }
  const status: Tx | null =
    opts.status === null ? null : { memo: `${REF} DISP`, memo_type: 'text', successful: true, source_account: PAYOUT, ...opts.status }
  return {
    async transaction(h) {
      if (opts.fail) throw new Error('Horizon 503')
      return h === H1 ? settlement : h === H2 ? status : null
    },
    async operations(h) {
      if (h !== H1) return []
      return [{ type: 'payment', amount: '12.3750000', asset_code: 'USDC', asset_issuer: ISSUER, to: PAYOUT, ...opts.op }, ...(opts.extraOps ?? [])]
    },
  }
}

describe('checkAgainstLedger', () => {
  it('a matching order is consistent', async () => {
    const r = await checkAgainstLedger(input(), fakeHorizon())
    expect(r).toMatchObject({ checked: true, consistent: true, mismatches: [], memoOnLedger: REF, amountOnLedger: '12.3750000', ledgerSeq: 6357000 })
    expect(r.statusTxs).toEqual([{ memo: `${REF} DISP`, txHash: H2, found: true, memoOnLedger: `${REF} DISP`, matches: true }])
  })

  it.each([
    ['tx not on the ledger', { tx: null }, 'tx_not_found'],
    ['tx failed on the ledger', { tx: { successful: false } }, 'tx_failed'],
    ['memo is another reference', { tx: { memo: 'TP-PHP-20261221-0002' } }, 'memo_mismatch'],
    ['memo is not text', { tx: { memo_type: 'hash' } }, 'memo_mismatch'],
    ['paid amount differs', { op: { amount: '12.3850000' } }, 'amount_mismatch'],
    ['two payments in one tx', { extraOps: [{ type: 'payment', amount: '1', asset_code: 'USDC', asset_issuer: ISSUER, to: PAYOUT }] }, 'amount_mismatch'],
    ['another asset issuer', { op: { asset_issuer: 'GFAKE' } }, 'asset_mismatch'],
    ['paid to another account', { op: { to: 'GSOMEONE' } }, 'destination_mismatch'],
    ['status tx memo differs', { status: { memo: `${REF} PAID` } }, 'status_tx_mismatch'],
    ['status tx missing', { status: null }, 'status_tx_mismatch'],
    ['status tx from another account', { status: { source_account: 'GOTHER' } }, 'status_tx_mismatch'],
  ] as const)('flags: %s', async (_label, opts, mismatch) => {
    const r = await checkAgainstLedger(input(), fakeHorizon(opts as Parameters<typeof fakeHorizon>[0]))
    expect(r.checked).toBe(true)
    expect(r.consistent).toBe(false)
    expect(r.mismatches).toContain(mismatch)
  })

  it('flags an order whose stored net USD differs from what was paid', async () => {
    const r = await checkAgainstLedger(input({ netUsd: '12.0000000' }), fakeHorizon())
    expect(r.mismatches).toEqual(['amount_mismatch'])
  })

  it('no settlement yet: not checked, not inconsistent', async () => {
    const r = await checkAgainstLedger(input({ leg: null }), fakeHorizon())
    expect(r).toMatchObject({ checked: false, consistent: false, note: 'no_settlement', mismatches: [] })
  })

  it('Horizon down: not checked, and never reported as a mismatch', async () => {
    const r = await checkAgainstLedger(input(), fakeHorizon({ fail: true }))
    expect(r).toMatchObject({ checked: false, consistent: false, note: 'horizon_unreachable', mismatches: [] })
  })
})
