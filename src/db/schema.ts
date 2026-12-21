/**
 * SCHEMA — the source of truth for every order state.
 *
 * Invariants (Docs / Transfer Order — State Model):
 *   1. A mock deposit reference ≠ settlement, it is only a trigger.
 *   2. Only the ledger can move settling → settled.
 *   3. 1 order ⇒ at most 1 live settlement leg.
 *   4. The tx memo = exactly reference_id, nothing appended.
 *   5. Every state transition records evidence.
 *   6. Write tx_hash to the DB BEFORE submitting.
 */
import { sql } from 'drizzle-orm'
import {
  check,
  date,
  index,
  integer,
  jsonb,
  numeric,
  pgEnum,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core'
import {
  MEMO_MAX_BYTES,
  ORDER_STATUSES,
  REFERENCE_ID_SQL_PATTERN,
  SETTLEMENT_STATUSES,
  CORRIDORS,
} from '@/src/domain/types'
import { PAYOUT_CHANGE_STATES, PAYOUT_STATUSES } from '@/src/domain/payout-types'
import { USER_ROLES } from '@/src/auth/roles'

export const orderStatus = pgEnum('order_status', ORDER_STATUSES)
export const settlementStatus = pgEnum('settlement_status', SETTLEMENT_STATUSES)
export const corridor = pgEnum('corridor', CORRIDORS)
export const userRole = pgEnum('user_role', USER_ROLES)
export const payoutStatus = pgEnum('payout_status', PAYOUT_STATUSES)
export const payoutChangeState = pgEnum('payout_change_state', PAYOUT_CHANGE_STATES)

// ─── transfer_orders ───────────────────────────────────────────────────────

export const transferOrders = pgTable(
  'transfer_orders',
  {
    id: uuid('id').primaryKey().defaultRandom(),

    /** Public, and carried in the tx memo. Reviewers reconcile against this string. */
    referenceId: text('reference_id').notNull(),

    /** URL access key. NEVER reaches the ledger, logs, or evidence. */
    accessToken: text('access_token').notNull(),

    corridor: corridor('corridor').notNull(),
    status: orderStatus('status').notNull().default('draft'),

    usdAmount: numeric('usd_amount', { precision: 20, scale: 7 }).notNull(),
    phpEstimate: numeric('php_estimate', { precision: 20, scale: 2 }),
    fxRate: numeric('fx_rate', { precision: 20, scale: 7 }),
    feeUsd: numeric('fee_usd', { precision: 20, scale: 7 }),

    quotedAt: timestamp('quoted_at', { withTimezone: true }),
    quoteExpiresAt: timestamp('quote_expires_at', { withTimezone: true }),
    confirmedAt: timestamp('confirmed_at', { withTimezone: true }),

    rejectReason: text('reject_reason'),

    /**
     * Phase 2: the signed-in sender who owns the order. NULL only for Phase 1
     * orders, which were created before login existed.
     */
    senderUserId: uuid('sender_user_id').references(() => users.id, { onDelete: 'restrict' }),

    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('transfer_orders_reference_id_key').on(t.referenceId),
    uniqueIndex('transfer_orders_access_token_key').on(t.accessToken),
    index('transfer_orders_status_idx').on(t.status),
    index('transfer_orders_sender_user_id_idx').on(t.senderUserId),
    check('reference_id_format', sql`${t.referenceId} ~ ${sql.raw(`'${REFERENCE_ID_SQL_PATTERN}'`)}`),
    // Redundant in logic (the regex already blocks it) but kept so a schema reader sees WHY
    // reference_id is length-capped: it has to fit inside Stellar's MEMO_TEXT.
    check('reference_id_fits_memo', sql`octet_length(${t.referenceId}) <= ${sql.raw(String(MEMO_MAX_BYTES))}`),
    check('usd_amount_positive', sql`${t.usdAmount} > 0`),
    // The corridor inside reference_id must match the corridor column. Without this check
    // an order with corridor='PHP' could still carry reference 'TP-VND-...' — and that wrong
    // string goes straight into the memo on the ledger, corrupting the evidence forever.
    check(
      'reference_id_matches_corridor',
      sql`${t.referenceId} LIKE 'TP-' || ${t.corridor}::text || '-%'`,
    ),
  ],
)

// ─── recipients ────────────────────────────────────────────────────────────

export const recipients = pgTable(
  'recipients',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    orderId: uuid('order_id')
      .notNull()
      .references(() => transferOrders.id, { onDelete: 'cascade' }),

    fullName: text('full_name').notNull(),
    bankName: text('bank_name').notNull(),
    accountNumber: text('account_number').notNull(),
    /** PHP: domestic bank code. Left as text because Phase 1 does not validate against real banks. */
    bankCode: text('bank_code'),

    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex('recipients_order_id_key').on(t.orderId)],
)

// ─── deposit_references ────────────────────────────────────────────────────

/**
 * Mock USD deposit reference. This is NOT a settlement — confirming it only pushes
 * the order to settlement_ready for the worker to pick up.
 */
export const depositReferences = pgTable(
  'deposit_references',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    orderId: uuid('order_id')
      .notNull()
      .references(() => transferOrders.id, { onDelete: 'cascade' }),

    /** Deposit instruction string (mock). Distinct from the order's reference_id. */
    depositReference: text('deposit_reference').notNull(),
    expectedUsdAmount: numeric('expected_usd_amount', { precision: 20, scale: 7 }).notNull(),

    confirmedAt: timestamp('confirmed_at', { withTimezone: true }),
    /** Starting mark for the SOW's "average time to settlement bind". */

    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('deposit_references_reference_key').on(t.depositReference),
    uniqueIndex('deposit_references_order_id_key').on(t.orderId),
  ],
)

// ─── settlements ───────────────────────────────────────────────────────────

export const settlements = pgTable(
  'settlements',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    orderId: uuid('order_id')
      .notNull()
      .references(() => transferOrders.id, { onDelete: 'restrict' }),

    /** Computed from the signed XDR and written here BEFORE submitting to Horizon. */
    txHash: text('tx_hash').notNull(),
    /** Signed XDR — fallback evidence for when the testnet reset wipes Horizon. */
    signedXdr: text('signed_xdr').notNull(),

    status: settlementStatus('status').notNull().default('submitted'),

    sourceAccount: text('source_account').notNull(),
    destinationAccount: text('destination_account').notNull(),
    assetCode: text('asset_code').notNull(),
    assetIssuer: text('asset_issuer').notNull(),
    amount: numeric('amount', { precision: 20, scale: 7 }).notNull(),
    /** Exactly equal to transfer_orders.reference_id. */
    memo: text('memo').notNull(),

    ledgerSeq: integer('ledger_seq'),
    /** Full Horizon response at confirmation — evidence that survives the reset. */
    horizonResponse: jsonb('horizon_response'),

    submittedAt: timestamp('submitted_at', { withTimezone: true }).notNull().defaultNow(),
    confirmedAt: timestamp('confirmed_at', { withTimezone: true }),
    failureReason: text('failure_reason'),
  },
  (t) => [
    uniqueIndex('settlements_tx_hash_key').on(t.txHash),
    // 1 order ⇒ at most 1 LIVE settlement. A tx that failed permanently (past its
    // timebounds) may be retried with a new leg. This is exactly D2's duplicate
    // settlement barrier — no separate app logic does this job.
    uniqueIndex('settlements_active_order_key')
      .on(t.orderId)
      .where(sql`status <> 'failed'`),
    check('memo_fits', sql`octet_length(${t.memo}) <= ${sql.raw(String(MEMO_MAX_BYTES))}`),
  ],
)

// ─── reference_counters ────────────────────────────────────────────────────

/** Hands out SEQ4 atomically per (corridor, UTC day). No races. */
export const referenceCounters = pgTable(
  'reference_counters',
  {
    corridor: corridor('corridor').notNull(),
    day: date('day').notNull(),
    nextSeq: integer('next_seq').notNull().default(1),
  },
  (t) => [primaryKey({ columns: [t.corridor, t.day] })],
)

// ─── order_events ──────────────────────────────────────────────────────────

/** Invariant #5: every state transition is recorded together with its evidence. */
export const orderEvents = pgTable(
  'order_events',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    orderId: uuid('order_id')
      .notNull()
      .references(() => transferOrders.id, { onDelete: 'cascade' }),

    fromStatus: orderStatus('from_status'),
    toStatus: orderStatus('to_status').notNull(),
    /** Who/what triggered it: 'user' | 'worker' | 'script:evidence-d2' ... */
    actor: text('actor').notNull(),
    /** External reference: a reference ID or a tx hash. */
    externalRef: text('external_ref'),
    detail: jsonb('detail'),

    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('order_events_order_id_idx').on(t.orderId, t.createdAt)],
)

// ─── Phase 2: users & sessions ────────────────────────────────────────────

export const users = pgTable(
  'users',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    /** Stored lower-cased and trimmed; the unique index relies on that. */
    email: text('email').notNull(),
    /** scrypt, self-describing format: see src/auth/password.ts. */
    passwordHash: text('password_hash').notNull(),
    role: userRole('role').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('users_email_key').on(t.email),
    check('email_is_normalized', sql`${t.email} = lower(btrim(${t.email}))`),
  ],
)

export const sessions = pgTable(
  'sessions',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    /** SHA-256 of the cookie value. The raw token is never stored. */
    tokenHash: text('token_hash').notNull(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex('sessions_token_hash_key').on(t.tokenHash), index('sessions_user_id_idx').on(t.userId)],
)

// ─── Phase 2: rate limiting ───────────────────────────────────────────────

/**
 * Fixed-window counters, one row per (key, window). Kept in Postgres so every
 * web instance sees the same count without adding Redis.
 */
export const rateLimitHits = pgTable(
  'rate_limit_hits',
  {
    key: text('key').notNull(),
    windowStart: timestamp('window_start', { withTimezone: true }).notNull(),
    count: integer('count').notNull().default(0),
  },
  (t) => [primaryKey({ columns: [t.key, t.windowStart] })],
)

// ─── Phase 2: simulated PHP payout instructions ───────────────────────────

/**
 * One instruction per ledger-confirmed settlement, never more. Both unique
 * indexes below are the real barrier; the app check in src/domain/payouts.ts
 * only turns a duplicate into a readable reason.
 *
 * SIMULATED: no bank is contacted. The full account number is deliberately not
 * copied here, only the masked form.
 */
export const payoutInstructions = pgTable(
  'payout_instructions',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    orderId: uuid('order_id')
      .notNull()
      .references(() => transferOrders.id, { onDelete: 'restrict' }),
    settlementId: uuid('settlement_id')
      .notNull()
      .references(() => settlements.id, { onDelete: 'restrict' }),
    /** Equal to transfer_orders.reference_id; carried in every status memo. */
    referenceId: text('reference_id').notNull(),

    phpAmount: numeric('php_amount', { precision: 20, scale: 2 }).notNull(),
    lockedFxRate: numeric('locked_fx_rate', { precision: 20, scale: 7 }).notNull(),
    /** The USD that settled on the ledger (order amount minus fee). */
    settledUsd: numeric('settled_usd', { precision: 20, scale: 7 }).notNull(),

    recipientName: text('recipient_name').notNull(),
    recipientBankName: text('recipient_bank_name').notNull(),
    recipientBankCode: text('recipient_bank_code'),
    recipientAccountMasked: text('recipient_account_masked').notNull(),

    status: payoutStatus('status').notNull().default('created'),

    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('payout_instructions_order_id_key').on(t.orderId),
    uniqueIndex('payout_instructions_settlement_id_key').on(t.settlementId),
    index('payout_instructions_status_idx').on(t.status),
    check('php_amount_positive', sql`${t.phpAmount} > 0`),
    check('payout_reference_fits_memo', sql`octet_length(${t.referenceId}) <= ${sql.raw(String(MEMO_MAX_BYTES))}`),
  ],
)

// ─── Phase 2: payout status changes, each one a Testnet transaction ────────

/**
 * One row per status change an operator asks for. Same discipline as
 * `settlements`: the tx hash and signed XDR are written BEFORE the submit, and
 * the instruction's status only moves when the ledger confirms the tx (in the
 * same DB transaction that marks this row `confirmed`).
 *
 * The tx is signed by the PAYOUT account, never the treasury, so it does not
 * compete for the treasury's sequence number.
 */
export const payoutStatusChanges = pgTable(
  'payout_status_changes',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    instructionId: uuid('instruction_id')
      .notNull()
      .references(() => payoutInstructions.id, { onDelete: 'restrict' }),
    fromStatus: payoutStatus('from_status').notNull(),
    toStatus: payoutStatus('to_status').notNull(),
    /** `<reference ID> <code>`, e.g. `TP-PHP-20261221-0001 DISP`. */
    memo: text('memo').notNull(),
    /** `operator:<user id>`. */
    actor: text('actor').notNull(),
    /** Optional operator note. Stored, never put on the ledger. */
    note: text('note'),

    state: payoutChangeState('state').notNull().default('requested'),
    txHash: text('tx_hash'),
    signedXdr: text('signed_xdr'),
    sourceAccount: text('source_account'),
    ledgerSeq: integer('ledger_seq'),
    horizonResponse: jsonb('horizon_response'),
    failureReason: text('failure_reason'),

    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    submittedAt: timestamp('submitted_at', { withTimezone: true }),
    confirmedAt: timestamp('confirmed_at', { withTimezone: true }),
  },
  (t) => [
    uniqueIndex('payout_status_changes_tx_hash_key').on(t.txHash),
    // One change in flight per instruction. A failed or confirmed change frees the slot.
    uniqueIndex('payout_status_changes_open_key')
      .on(t.instructionId)
      .where(sql`state in ('requested', 'submitted')`),
    index('payout_status_changes_instruction_idx').on(t.instructionId),
    check('payout_change_memo_fits', sql`octet_length(${t.memo}) <= ${sql.raw(String(MEMO_MAX_BYTES))}`),
    check('payout_change_hash_when_sent', sql`${t.state} = 'requested' or ${t.state} = 'failed' or (${t.txHash} is not null and ${t.signedXdr} is not null)`),
  ],
)

// ─── Phase 2: partner API keys ────────────────────────────────────────────

/**
 * One row per issued key. The key is shown once at issuance; only its SHA-256
 * is kept. `key_prefix` is the public, non-secret part used to find the row.
 */
export const partnerApiKeys = pgTable(
  'partner_api_keys',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    partnerName: text('partner_name').notNull(),
    keyPrefix: text('key_prefix').notNull(),
    keyHash: text('key_hash').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    revokedAt: timestamp('revoked_at', { withTimezone: true }),
  },
  (t) => [uniqueIndex('partner_api_keys_prefix_key').on(t.keyPrefix)],
)
