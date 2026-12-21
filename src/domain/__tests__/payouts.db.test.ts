/**
 * Phase 2 D1: one ledger-confirmed settlement creates exactly one simulated
 * payout instruction, and every invalid case is refused with its reason.
 */
import { eq } from 'drizzle-orm'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { db } from '@/src/db/client'
import { payoutInstructions } from '@/src/db/schema'
import {
  PayoutRejectedError,
  createMissingPayoutInstructions,
  createPayoutInstruction,
  maskAccountNumber,
} from '@/src/domain/payouts'
import {
  P2_REF_LIKE,
  cleanupPhase2Data,
  closeDb,
  ensureSchema,
  orderReadyToSettle,
  settledOrder,
} from './phase2-db'

const instructionsOf = (orderId: string) =>
  db.select().from(payoutInstructions).where(eq(payoutInstructions.orderId, orderId))

async function expectRejected(p: Promise<unknown>, reason: string) {
  const err = await p.then(
    () => null,
    (e: unknown) => e,
  )
  expect(err).toBeInstanceOf(PayoutRejectedError)
  expect((err as PayoutRejectedError).reason).toBe(reason)
}

beforeAll(async () => {
  await ensureSchema()
  await cleanupPhase2Data()
})
beforeEach(cleanupPhase2Data)
afterAll(async () => {
  await cleanupPhase2Data()
  await closeDb()
})

describe('createPayoutInstruction', () => {
  it('creates one instruction carrying the locked quote and a masked account', async () => {
    const order = await settledOrder('100')
    const row = await createPayoutInstruction(order.id)

    expect(row.referenceId).toBe(order.referenceId)
    expect(row.status).toBe('created')
    expect(row.phpAmount).toBe('5593.50')
    expect(row.lockedFxRate).toBe('56.5000000')
    expect(row.settledUsd).toBe('99.0000000')
    expect(row.recipientAccountMasked).toBe('****6789')
    expect(row.recipientBankName).toBe('BDO Unibank')
    expect(await instructionsOf(order.id)).toHaveLength(1)
  })

  it('refuses a second instruction for the same settlement', async () => {
    const order = await settledOrder('250')
    await createPayoutInstruction(order.id)
    await expectRejected(createPayoutInstruction(order.id), 'duplicate_instruction')
    expect(await instructionsOf(order.id)).toHaveLength(1)
  })

  it('creates exactly one row when two calls race', async () => {
    const order = await settledOrder('75')
    const results = await Promise.allSettled([
      createPayoutInstruction(order.id),
      createPayoutInstruction(order.id),
    ])
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1)
    const rejected = results.find((r) => r.status === 'rejected') as PromiseRejectedResult
    expect((rejected.reason as PayoutRejectedError).reason).toBe('duplicate_instruction')
    expect(await instructionsOf(order.id)).toHaveLength(1)
  })

  it('refuses an order that has not settled', async () => {
    const order = await orderReadyToSettle('100')
    await expectRejected(createPayoutInstruction(order.id), 'settlement_not_confirmed')
    expect(await instructionsOf(order.id)).toHaveLength(0)
  })

  it('refuses a leg that is submitted but not ledger-confirmed', async () => {
    const order = await settledOrder('100', { status: 'submitted' })
    expect(order.status).toBe('settling')
    await expectRejected(createPayoutInstruction(order.id), 'settlement_not_confirmed')
  })

  it('refuses a leg whose amount differs from the net USD', async () => {
    const order = await settledOrder('100', { amount: '98.0000000' })
    await expectRejected(createPayoutInstruction(order.id), 'mismatched_amount')
    expect(await instructionsOf(order.id)).toHaveLength(0)
  })

  it('refuses a leg whose memo is not the reference ID', async () => {
    const order = await settledOrder('100', { memo: 'TP-PHP-20970601-9999' })
    await expectRejected(createPayoutInstruction(order.id), 'mismatched_memo')
    expect(await instructionsOf(order.id)).toHaveLength(0)
  })
})

describe('createMissingPayoutInstructions', () => {
  it('creates one per settled order and reports refused ones', async () => {
    const a = await settledOrder('10')
    const b = await settledOrder('20')
    const bad = await settledOrder('30', { amount: '1.0000000' })
    await orderReadyToSettle('40')

    const first = await createMissingPayoutInstructions({ referenceLike: P2_REF_LIKE })
    expect(first.created.sort()).toEqual([a.referenceId, b.referenceId].sort())
    expect(first.rejected).toEqual([{ referenceId: bad.referenceId, reason: 'mismatched_amount' }])

    // Second pass: nothing new, never a duplicate.
    const second = await createMissingPayoutInstructions({ referenceLike: P2_REF_LIKE })
    expect(second.created).toEqual([])
  })
})

describe('maskAccountNumber', () => {
  it('keeps only the last four characters', () => {
    expect(maskAccountNumber('00123456789')).toBe('****6789')
    expect(maskAccountNumber('1234')).toBe('1234')
  })
})
