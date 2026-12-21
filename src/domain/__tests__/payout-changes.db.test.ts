/**
 * Phase 2 D1: the mock payout lifecycle. An operator asks for a status move,
 * the worker anchors it with one Testnet tx (faked here), and only a ledger
 * confirmation moves the instruction.
 */
import { createHash } from 'node:crypto'
import { eq } from 'drizzle-orm'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { db } from '@/src/db/client'
import { payoutInstructions, payoutStatusChanges } from '@/src/db/schema'
import {
  PayoutChangeError,
  listChangesForInstruction,
  requestPayoutStatusChange,
} from '@/src/domain/payout-changes'
import type { PayoutStatus } from '@/src/domain/payout-types'
import { createPayoutInstruction } from '@/src/domain/payouts'
import { createMemoryLock } from '@/src/worker/lock'
import { anchorPayoutChanges } from '@/src/worker/payout-anchor'
import type { PayoutAnchorPort } from '@/src/worker/payout-anchor'
import type { PollResult, SubmitResult } from '@/src/worker/ports'
import { P2_REF_LIKE, cleanupPhase2Data, closeDb, ensureSchema, settledOrder } from './phase2-db'

const ACTOR = 'operator:test'

// ─── A small fake of the payout account on the ledger ──────────────────────

interface FakeOpts {
  onSubmit?: (xdr: string, hash: string) => SubmitResult | undefined
  onPoll?: (hash: string) => PollResult | undefined
  forbidBuild?: boolean
  deadlineMs?: number
}

function fakePayoutLedger(opts: FakeOpts = {}) {
  const ledger = new Map<string, number>()
  const calls: string[] = []
  let ledgerSeq = 1000
  const port: PayoutAnchorPort = {
    async buildStatusTx({ memo }) {
      if (opts.forbidBuild) throw new Error('build must not be called')
      calls.push(`build:${memo}`)
      const txHash = createHash('sha256').update(`${memo}:${calls.length}:${Math.random()}`).digest('hex')
      const deadlineMs = opts.deadlineMs ?? Date.now() + 60_000
      return { txHash, signedXdr: `XDR:${txHash}:${deadlineMs}`, source: 'GPAYOUTTEST', memo, maxTimeSec: 0, deadlineMs }
    },
    async submitSignedXdr(xdr) {
      const txHash = xdr.split(':')[1]!
      calls.push(`submit:${txHash}`)
      const override = opts.onSubmit?.(xdr, txHash)
      if (override) return override
      const seq = ledger.get(txHash) ?? ++ledgerSeq
      ledger.set(txHash, seq)
      return { ok: true, txHash, ledgerSeq: seq }
    },
    async pollTransaction(txHash) {
      calls.push(`poll:${txHash}`)
      const override = opts.onPoll?.(txHash)
      if (override) return override
      const seq = ledger.get(txHash)
      return seq ? { found: true, ledgerSeq: seq, txSuccessful: true } : { found: false, reason: 'deadline' }
    },
    async deadlineMsFromXdr(xdr) {
      return Number(xdr.split(':')[2])
    },
  }
  return { port, ledger, calls }
}

const anchor = (port: PayoutAnchorPort, now?: () => number) =>
  anchorPayoutChanges({ port, lock: createMemoryLock(), referenceLike: P2_REF_LIKE, now })

async function newInstruction() {
  const order = await settledOrder('120')
  return createPayoutInstruction(order.id)
}

const statusOf = async (id: string) =>
  (await db.select().from(payoutInstructions).where(eq(payoutInstructions.id, id)))[0]!.status

async function expectRefused(p: Promise<unknown>, code: string) {
  const err = await p.then(
    () => null,
    (e: unknown) => e,
  )
  expect(err).toBeInstanceOf(PayoutChangeError)
  expect((err as PayoutChangeError).code).toBe(code)
}

const request = (instructionId: string, to: PayoutStatus) =>
  requestPayoutStatusChange({ instructionId, to, actor: ACTOR })

beforeAll(async () => {
  await ensureSchema()
  await cleanupPhase2Data()
})
beforeEach(cleanupPhase2Data)
afterAll(async () => {
  await cleanupPhase2Data()
  await closeDb()
})

describe('requestPayoutStatusChange', () => {
  it('records the request with the memo and leaves the instruction where it is', async () => {
    const ins = await newInstruction()
    const change = await request(ins.id, 'dispatched')
    expect(change.state).toBe('requested')
    expect(change.memo).toBe(`${ins.referenceId} DISP`)
    expect(Buffer.byteLength(change.memo)).toBeLessThanOrEqual(28)
    expect(await statusOf(ins.id)).toBe('created')
  })

  it('refuses a move PAYOUT_TRANSITIONS does not allow', async () => {
    const ins = await newInstruction()
    await expectRefused(request(ins.id, 'paid'), 'invalid_payout_transition')
    await expectRefused(request(ins.id, 'created'), 'invalid_payout_transition')
  })

  it('allows one change in flight per instruction, even under a race', async () => {
    const ins = await newInstruction()
    const results = await Promise.allSettled([request(ins.id, 'dispatched'), request(ins.id, 'dispatched')])
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1)
    const rejected = results.find((r) => r.status === 'rejected') as PromiseRejectedResult
    expect((rejected.reason as PayoutChangeError).code).toBe('change_in_flight')
  })

  it('refuses an unknown instruction', async () => {
    await expectRefused(request('00000000-0000-0000-0000-000000000000', 'dispatched'), 'instruction_not_found')
  })
})

describe('anchorPayoutChanges', () => {
  it('walks created -> dispatched -> paid, one confirmed ledger tx per move', async () => {
    const ins = await newInstruction()
    const fake = fakePayoutLedger()

    await request(ins.id, 'dispatched')
    const first = await anchor(fake.port)
    expect(first.map((o) => o.kind)).toEqual(['confirmed'])
    expect(await statusOf(ins.id)).toBe('dispatched')

    await request(ins.id, 'paid')
    const second = await anchor(fake.port)
    expect(second[0]).toMatchObject({ kind: 'confirmed', memo: `${ins.referenceId} PAID` })
    expect(await statusOf(ins.id)).toBe('paid')

    const history = await listChangesForInstruction(db, ins.id)
    expect(history.map((c) => [c.toStatus, c.state])).toEqual([
      ['paid', 'confirmed'],
      ['dispatched', 'confirmed'],
    ])
    expect(history.every((c) => c.txHash && c.ledgerSeq)).toBe(true)
    expect(fake.ledger.size).toBe(2)

    // paid is terminal.
    await expectRefused(request(ins.id, 'returned'), 'invalid_payout_transition')
  })

  it('writes the tx hash to the DB before submitting', async () => {
    const ins = await newInstruction()
    const change = await request(ins.id, 'dispatched')
    let rowAtSubmit: typeof payoutStatusChanges.$inferSelect | undefined
    const fake = fakePayoutLedger()
    // Look at the row from inside submit: what the DB holds at the moment the tx leaves.
    const port: PayoutAnchorPort = {
      ...fake.port,
      async submitSignedXdr(xdr) {
        const [row] = await db.select().from(payoutStatusChanges).where(eq(payoutStatusChanges.id, change.id))
        rowAtSubmit = row
        return fake.port.submitSignedXdr(xdr)
      },
    }
    await anchor(port)
    expect(rowAtSubmit?.state).toBe('submitted')
    expect(rowAtSubmit?.txHash).toMatch(/^[0-9a-f]{64}$/)
    expect(rowAtSubmit?.signedXdr).toContain(rowAtSubmit!.txHash!)
  })

  it('a rejected submit fails the change, keeps the status, and lets the operator ask again', async () => {
    const ins = await newInstruction()
    await request(ins.id, 'dispatched')
    const broken = fakePayoutLedger({
      onSubmit: (_x, txHash) => ({
        ok: false,
        txHash,
        error: { kind: 'tx_insufficient_balance', retryable: false, resolution: 'fail', message: 'underfunded' },
      }),
    })
    const [out] = await anchor(broken.port)
    expect(out).toMatchObject({ kind: 'failed', reason: 'submit_tx_insufficient_balance' })
    expect(await statusOf(ins.id)).toBe('created')

    await request(ins.id, 'dispatched')
    const [retry] = await anchor(fakePayoutLedger().port)
    expect(retry!.kind).toBe('confirmed')
    expect(await statusOf(ins.id)).toBe('dispatched')
  })

  it('a timeout is never concluded early: pending before the deadline, failed after it', async () => {
    const ins = await newInstruction()
    await request(ins.id, 'dispatched')
    const deadlineMs = Date.now() + 60_000
    const timeout = fakePayoutLedger({
      deadlineMs,
      onSubmit: (_x, txHash) => ({
        ok: false,
        txHash,
        error: { kind: 'timeout', retryable: true, resolution: 'poll', message: '504' },
      }),
      onPoll: () => ({ found: false, reason: 'error' }),
    })
    const [early] = await anchor(timeout.port)
    expect(early!.kind).toBe('pending')
    expect(await statusOf(ins.id)).toBe('created')

    // Next pass resumes the SAME tx (no rebuild); now past the deadline and still absent.
    const late = fakePayoutLedger({ forbidBuild: true, onSubmit: (_x, txHash) => ({ ok: false, txHash, error: { kind: 'tx_too_late', retryable: false, resolution: 'fail', message: 'late' } }) })
    const [out] = await anchor(late.port, () => deadlineMs + 1)
    expect(out).toMatchObject({ kind: 'failed', reason: 'resume:not_on_ledger' })
    expect(await statusOf(ins.id)).toBe('created')
  })

  it('resumes a submitted change with its old XDR, never rebuilding', async () => {
    const ins = await newInstruction()
    await request(ins.id, 'dispatched')
    // First pass: submit "times out" but the tx actually landed.
    const first = fakePayoutLedger({
      onSubmit: (_x, txHash) => ({ ok: false, txHash, error: { kind: 'timeout', retryable: true, resolution: 'poll', message: '504' } }),
      onPoll: () => ({ found: false, reason: 'aborted' }),
    })
    const [pending] = await anchor(first.port)
    expect(pending!.kind).toBe('pending')
    const [row] = await listChangesForInstruction(db, ins.id)

    const second = fakePayoutLedger({ forbidBuild: true })
    const [out] = await anchor(second.port)
    expect(out).toMatchObject({ kind: 'confirmed', txHash: row!.txHash })
    expect(second.calls).toEqual([`submit:${row!.txHash}`])
    expect(await statusOf(ins.id)).toBe('dispatched')
  })

  it('tx_bad_seq: confirmed if the tx is on the ledger, failed if it is not', async () => {
    const a = await newInstruction()
    const b = await newInstruction()
    await request(a.id, 'dispatched')
    await request(b.id, 'dispatched')
    let n = 0
    const fake = fakePayoutLedger({
      onSubmit: (_x, txHash) => {
        n += 1
        if (n === 1) fake.ledger.set(txHash, 5555) // landed despite the error
        return { ok: false, txHash, error: { kind: 'tx_bad_seq', retryable: true, resolution: 'rebuild', message: 'bad seq' } }
      },
    })
    const outcomes = await anchor(fake.port)
    expect(outcomes.map((o) => o.kind)).toEqual(['confirmed', 'failed'])
    expect(outcomes[1]!.reason).toBe('tx_bad_seq:not_on_ledger')
  })

  it('does nothing when another instance holds the payout lock', async () => {
    const ins = await newInstruction()
    await request(ins.id, 'dispatched')
    const lock = createMemoryLock()
    const held = await lock.acquire()
    const fake = fakePayoutLedger()
    const out = await anchorPayoutChanges({ port: fake.port, lock, referenceLike: P2_REF_LIKE })
    await held!.release()
    expect(out).toEqual([])
    expect(fake.calls).toEqual([])
  })
})
