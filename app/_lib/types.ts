/**
 * TYPES SHARED between the route handlers and the UI.
 *
 * This file imports NOTHING from `src/` — a client component can import it
 * without pulling the db client or the stellar sdk into the browser bundle.
 *
 * Invariant: there is no `accessToken` field here. The token appears exactly
 * once, in the body of POST /api/orders (the CreateOrderResponse type).
 */
import type { UserRole } from '@/src/auth/roles'
import type { OrderStatus } from '@/src/domain/types'
import type { PayoutChangeState, PayoutStatus } from '@/src/domain/payout-types'
import type { LedgerCheck } from '@/src/verify/ledger-check'

export type { LedgerCheck, OrderStatus, PayoutChangeState, PayoutStatus, UserRole }

/** The signed-in user as the UI sees it. No password hash, no session token. */
export interface PublicUser {
  id: string
  email: string
  role: UserRole
}

export interface MeResponse {
  user: PublicUser
}

export interface PublicRecipient {
  fullName: string
  bankName: string
  bankCode: string | null
  /** Last 4 digits only — the full account number never leaves the server. */
  accountNumberMasked: string
}

export interface PublicDeposit {
  depositReference: string
  expectedUsdAmount: string
  confirmedAt: string | null
}

export interface PublicSettlement {
  txHash: string
  status: 'submitted' | 'confirmed' | 'failed'
  memo: string
  amount: string
  assetCode: string
  ledgerSeq: number | null
  submittedAt: string
  confirmedAt: string | null
  failureReason: string | null
  /** stellar.expert testnet link — what reviewers click. */
  explorerUrl: string
}

export interface PublicOrder {
  /** Public, and also the memo on the ledger. */
  referenceId: string
  corridor: string
  status: OrderStatus
  usdAmount: string
  feeUsd: string | null
  netUsd: string | null
  fxRate: string | null
  phpEstimate: string | null
  quotedAt: string | null
  quoteExpiresAt: string | null
  confirmedAt: string | null
  rejectReason: string | null
  createdAt: string
  updatedAt: string
  recipient: PublicRecipient | null
  deposit: PublicDeposit | null
  settlement: PublicSettlement | null
}

/** The ONLY response that carries the access token. */
export interface CreateOrderResponse {
  order: PublicOrder
  accessToken: string
}

export interface OrderResponse {
  order: PublicOrder
}

export interface ApiErrorBody {
  error: string
  message: string
  /** Only on a 409 caused by a status mismatch — lets the UI resync. */
  currentStatus?: OrderStatus
  /** Only on a 400 raised by Zod. */
  issues?: { path: string; message: string }[]
}

// ─── Phase 2: payouts (operator view) ──────────────────────────────────────

export interface PayoutChangeView {
  fromStatus: PayoutStatus
  toStatus: PayoutStatus
  state: PayoutChangeState
  /** `<reference ID> <code>` — the memo of the status tx. */
  memo: string
  txHash: string | null
  explorerUrl: string | null
  ledgerSeq: number | null
  failureReason: string | null
  createdAt: string
  confirmedAt: string | null
}

export interface OperatorPayout {
  id: string
  referenceId: string
  status: PayoutStatus
  phpAmount: string
  settledUsd: string
  lockedFxRate: string
  recipientName: string
  recipientBankName: string
  recipientAccountMasked: string
  settlementTxHash: string
  settlementExplorerUrl: string
  /** Moves the operator may ask for now. Empty while a change is in flight. */
  nextStatuses: PayoutStatus[]
  /** The change waiting for its ledger confirmation, if any. */
  pending: PayoutChangeView | null
  /** Every change, newest first. */
  history: PayoutChangeView[]
  createdAt: string
  updatedAt: string
}

export interface OperatorPayoutsResponse {
  payouts: OperatorPayout[]
}

export interface OperatorPayoutResponse {
  payout: OperatorPayout
}

// ─── Phase 2: public tracking page ─────────────────────────────────────────

/**
 * What anyone holding a reference ID may see. Nothing here identifies the
 * recipient; amounts and memo are already public on the ledger.
 */
export interface TrackingView {
  referenceId: string
  status: OrderStatus
  rejectReason: string | null
  quote: {
    usdAmount: string
    feeUsd: string | null
    netUsd: string | null
    fxRate: string | null
    phpEstimate: string | null
    quotedAt: string | null
    quoteExpiresAt: string | null
  }
  deposit: { depositReference: string; confirmedAt: string | null } | null
  settlement: {
    txHash: string
    status: 'submitted' | 'confirmed' | 'failed'
    memo: string
    amount: string
    assetCode: string
    ledgerSeq: number | null
    confirmedAt: string | null
    explorerUrl: string
  } | null
  payout: {
    status: PayoutStatus
    phpAmount: string
    updatedAt: string
    pending: PayoutChangeView | null
    history: PayoutChangeView[]
  } | null
  /** Ledger read-back, or null when the caller did not ask for it. */
  ledgerCheck: LedgerCheck | null
  createdAt: string
}

// ─── Phase 2: partner lookup API (docs/partner-api.openapi.yaml) ──────────

export interface PartnerOrderLookup {
  referenceId: string
  status: OrderStatus
  rejectReason: string | null
  quote: {
    usdAmount: string
    feeUsd: string | null
    netUsd: string | null
    fxRate: string | null
    phpEstimate: string | null
  }
  settlement: {
    txHash: string
    status: 'submitted' | 'confirmed' | 'failed'
    memo: string
    amount: string
    assetCode: string
    ledgerSeq: number | null
    confirmedAt: string | null
    explorerUrl: string
  } | null
  ledgerCheck: LedgerCheck
  payout: {
    status: PayoutStatus
    phpAmount: string
    updatedAt: string
    changes: {
      from: PayoutStatus
      to: PayoutStatus
      memo: string
      txHash: string
      ledgerSeq: number | null
      confirmedAt: string | null
      explorerUrl: string
    }[]
  } | null
}
