/**
 * PAYOUT CONTRACT (Phase 2) - kept apart from types.ts, which is frozen with
 * the Phase 1 evidence.
 *
 * A payout instruction is SIMULATED: no bank or e-wallet is contacted. It is
 * created from exactly one ledger-confirmed settlement and then walks a mock
 * lifecycle that an operator drives.
 */

export const PAYOUT_STATUSES = ['created', 'dispatched', 'paid', 'failed', 'returned'] as const
export type PayoutStatus = (typeof PAYOUT_STATUSES)[number]

/** Legal payout status moves. Read from here only, never copied. */
export const PAYOUT_TRANSITIONS: Readonly<Record<PayoutStatus, readonly PayoutStatus[]>> = {
  created: ['dispatched'],
  dispatched: ['paid', 'failed', 'returned'],
  paid: [],
  failed: [],
  returned: [],
} as const

export const PAYOUT_TERMINAL_STATUSES: readonly PayoutStatus[] = ['paid', 'failed', 'returned']

export function canMovePayout(from: PayoutStatus, to: PayoutStatus): boolean {
  return PAYOUT_TRANSITIONS[from].includes(to)
}

/**
 * Why an instruction was refused. Written to logs and to the D1 result table,
 * never shown with internal IDs.
 */
export const PAYOUT_REJECT_REASONS = [
  /** The order is not settled, or its active leg is not ledger-confirmed. */
  'settlement_not_confirmed',
  /** An instruction already exists for this order / settlement. */
  'duplicate_instruction',
  /** Settlement amount differs from the order's net USD. */
  'mismatched_amount',
  /** Settlement memo differs from the order's reference ID. */
  'mismatched_memo',
] as const
export type PayoutRejectReason = (typeof PAYOUT_REJECT_REASONS)[number]

// ─── Status changes anchored on the ledger ─────────────────────────────────

/**
 * Every payout status change is announced by one Testnet transaction whose
 * memo is `<reference ID> <code>`. The change only counts once the ledger has
 * confirmed that transaction:
 *
 *   requested  -> operator asked, nothing signed yet
 *   submitted  -> tx hash + signed XDR written, pushed to Horizon
 *   confirmed  -> on the ledger; the instruction status moved in the same DB transaction
 *   failed     -> can never reach the ledger; the instruction status did NOT move
 */
export const PAYOUT_CHANGE_STATES = ['requested', 'submitted', 'confirmed', 'failed'] as const
export type PayoutChangeState = (typeof PAYOUT_CHANGE_STATES)[number]

/** Short status codes for the memo. `TP-PHP-YYYYMMDD-NNNN` (20 bytes) + space + 4 = 25 <= 28. */
export const PAYOUT_MEMO_CODES: Readonly<Record<Exclude<PayoutStatus, 'created'>, string>> = {
  dispatched: 'DISP',
  paid: 'PAID',
  failed: 'FAIL',
  returned: 'RTND',
}

export function payoutStatusMemo(referenceId: string, to: PayoutStatus): string {
  if (to === 'created') throw new Error('created is the initial status, it is never announced as a change')
  return `${referenceId} ${PAYOUT_MEMO_CODES[to]}`
}
