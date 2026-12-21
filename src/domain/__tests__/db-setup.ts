/**
 * Build the schema for integration tests.
 *
 * The real migrations come from another lane (src/db/migrations). Tests must not
 * depend on whether those have run, so here we rebuild exactly the tables we
 * need with idempotent DDL (CREATE ... IF NOT EXISTS). If the migrations ran
 * first, every statement here is a no-op.
 *
 * Test data is isolated by DATE: every order/counter in the tests uses a day in
 * 2099 or 2019, so it never touches another lane's evidence data.
 */
import 'dotenv/config'
import { sql } from 'drizzle-orm'
import postgres from 'postgres'
import { db } from '@/src/db/client'
import {
  CORRIDORS,
  MEMO_MAX_BYTES,
  ORDER_STATUSES,
  REFERENCE_ID_SQL_PATTERN,
  SETTLEMENT_STATUSES,
} from '@/src/domain/types'
import { USER_ROLES } from '@/src/auth/roles'
import { PAYOUT_CHANGE_STATES, PAYOUT_STATUSES } from '@/src/domain/payout-types'

const enumDdl = (name: string, values: readonly string[]) =>
  `DO $$ BEGIN CREATE TYPE ${name} AS ENUM (${values.map((v) => `'${v}'`).join(', ')});` +
  ` EXCEPTION WHEN duplicate_object THEN NULL; END $$;`

const STATEMENTS: string[] = [
  enumDdl('order_status', ORDER_STATUSES),
  enumDdl('settlement_status', SETTLEMENT_STATUSES),
  enumDdl('corridor', CORRIDORS),

  `CREATE TABLE IF NOT EXISTS transfer_orders (
     id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
     reference_id text NOT NULL,
     access_token text NOT NULL,
     corridor corridor NOT NULL,
     status order_status NOT NULL DEFAULT 'draft',
     usd_amount numeric(20,7) NOT NULL,
     php_estimate numeric(20,2),
     fx_rate numeric(20,7),
     fee_usd numeric(20,7),
     quoted_at timestamptz,
     quote_expires_at timestamptz,
     confirmed_at timestamptz,
     reject_reason text,
     created_at timestamptz NOT NULL DEFAULT now(),
     updated_at timestamptz NOT NULL DEFAULT now(),
     CONSTRAINT reference_id_format CHECK (reference_id ~ '${REFERENCE_ID_SQL_PATTERN}'),
     CONSTRAINT reference_id_fits_memo CHECK (octet_length(reference_id) <= ${MEMO_MAX_BYTES}),
     CONSTRAINT usd_amount_positive CHECK (usd_amount > 0),
     CONSTRAINT reference_id_matches_corridor CHECK (reference_id LIKE 'TP-' || corridor::text || '-%')
   );`,
  // CREATE TABLE IF NOT EXISTS cannot patch a table left over from an old migration.
  `DO $$ BEGIN
     ALTER TABLE transfer_orders ADD CONSTRAINT reference_id_matches_corridor
       CHECK (reference_id LIKE 'TP-' || corridor::text || '-%');
   EXCEPTION WHEN duplicate_object THEN NULL; END $$;`,
  `CREATE UNIQUE INDEX IF NOT EXISTS transfer_orders_reference_id_key ON transfer_orders (reference_id);`,
  `CREATE UNIQUE INDEX IF NOT EXISTS transfer_orders_access_token_key ON transfer_orders (access_token);`,
  `CREATE INDEX IF NOT EXISTS transfer_orders_status_idx ON transfer_orders (status);`,

  `CREATE TABLE IF NOT EXISTS recipients (
     id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
     order_id uuid NOT NULL REFERENCES transfer_orders(id) ON DELETE CASCADE,
     full_name text NOT NULL,
     bank_name text NOT NULL,
     account_number text NOT NULL,
     bank_code text,
     created_at timestamptz NOT NULL DEFAULT now()
   );`,
  `CREATE UNIQUE INDEX IF NOT EXISTS recipients_order_id_key ON recipients (order_id);`,

  `CREATE TABLE IF NOT EXISTS deposit_references (
     id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
     order_id uuid NOT NULL REFERENCES transfer_orders(id) ON DELETE CASCADE,
     deposit_reference text NOT NULL,
     expected_usd_amount numeric(20,7) NOT NULL,
     confirmed_at timestamptz,
     created_at timestamptz NOT NULL DEFAULT now()
   );`,
  `CREATE UNIQUE INDEX IF NOT EXISTS deposit_references_reference_key ON deposit_references (deposit_reference);`,
  `CREATE UNIQUE INDEX IF NOT EXISTS deposit_references_order_id_key ON deposit_references (order_id);`,

  `CREATE TABLE IF NOT EXISTS settlements (
     id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
     order_id uuid NOT NULL REFERENCES transfer_orders(id) ON DELETE RESTRICT,
     tx_hash text NOT NULL,
     signed_xdr text NOT NULL,
     status settlement_status NOT NULL DEFAULT 'submitted',
     source_account text NOT NULL,
     destination_account text NOT NULL,
     asset_code text NOT NULL,
     asset_issuer text NOT NULL,
     amount numeric(20,7) NOT NULL,
     memo text NOT NULL,
     ledger_seq integer,
     horizon_response jsonb,
     submitted_at timestamptz NOT NULL DEFAULT now(),
     confirmed_at timestamptz,
     failure_reason text,
     CONSTRAINT memo_fits CHECK (octet_length(memo) <= ${MEMO_MAX_BYTES})
   );`,
  `CREATE UNIQUE INDEX IF NOT EXISTS settlements_tx_hash_key ON settlements (tx_hash);`,
  `CREATE UNIQUE INDEX IF NOT EXISTS settlements_active_order_key ON settlements (order_id) WHERE status <> 'failed';`,

  `CREATE TABLE IF NOT EXISTS reference_counters (
     corridor corridor NOT NULL,
     day date NOT NULL,
     next_seq integer NOT NULL DEFAULT 1,
     PRIMARY KEY (corridor, day)
   );`,

  `CREATE TABLE IF NOT EXISTS order_events (
     id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
     order_id uuid NOT NULL REFERENCES transfer_orders(id) ON DELETE CASCADE,
     from_status order_status,
     to_status order_status NOT NULL,
     actor text NOT NULL,
     external_ref text,
     detail jsonb,
     created_at timestamptz NOT NULL DEFAULT now()
   );`,
  `CREATE INDEX IF NOT EXISTS order_events_order_id_idx ON order_events (order_id, created_at);`,

  // ── Phase 2 ──
  enumDdl('user_role', USER_ROLES),
  enumDdl('payout_status', PAYOUT_STATUSES),
  `CREATE TABLE IF NOT EXISTS users (
     id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
     email text NOT NULL,
     password_hash text NOT NULL,
     role user_role NOT NULL,
     created_at timestamptz NOT NULL DEFAULT now(),
     CONSTRAINT email_is_normalized CHECK (email = lower(btrim(email)))
   );`,
  `CREATE UNIQUE INDEX IF NOT EXISTS users_email_key ON users (email);`,
  `CREATE TABLE IF NOT EXISTS sessions (
     id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
     token_hash text NOT NULL,
     user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
     expires_at timestamptz NOT NULL,
     created_at timestamptz NOT NULL DEFAULT now()
   );`,
  `CREATE UNIQUE INDEX IF NOT EXISTS sessions_token_hash_key ON sessions (token_hash);`,
  `CREATE TABLE IF NOT EXISTS rate_limit_hits (
     key text NOT NULL,
     window_start timestamptz NOT NULL,
     count integer NOT NULL DEFAULT 0,
     PRIMARY KEY (key, window_start)
   );`,
  `ALTER TABLE transfer_orders ADD COLUMN IF NOT EXISTS sender_user_id uuid REFERENCES users(id) ON DELETE RESTRICT;`,
  `CREATE TABLE IF NOT EXISTS payout_instructions (
     id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
     order_id uuid NOT NULL REFERENCES transfer_orders(id) ON DELETE RESTRICT,
     settlement_id uuid NOT NULL REFERENCES settlements(id) ON DELETE RESTRICT,
     reference_id text NOT NULL,
     php_amount numeric(20,2) NOT NULL,
     locked_fx_rate numeric(20,7) NOT NULL,
     settled_usd numeric(20,7) NOT NULL,
     recipient_name text NOT NULL,
     recipient_bank_name text NOT NULL,
     recipient_bank_code text,
     recipient_account_masked text NOT NULL,
     status payout_status NOT NULL DEFAULT 'created',
     created_at timestamptz NOT NULL DEFAULT now(),
     updated_at timestamptz NOT NULL DEFAULT now(),
     CONSTRAINT php_amount_positive CHECK (php_amount > 0),
     CONSTRAINT payout_reference_fits_memo CHECK (octet_length(reference_id) <= ${MEMO_MAX_BYTES})
   );`,
  `CREATE UNIQUE INDEX IF NOT EXISTS payout_instructions_order_id_key ON payout_instructions (order_id);`,
  `CREATE UNIQUE INDEX IF NOT EXISTS payout_instructions_settlement_id_key ON payout_instructions (settlement_id);`,
  enumDdl('payout_change_state', PAYOUT_CHANGE_STATES),
  `CREATE TABLE IF NOT EXISTS payout_status_changes (
     id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
     instruction_id uuid NOT NULL REFERENCES payout_instructions(id) ON DELETE RESTRICT,
     from_status payout_status NOT NULL,
     to_status payout_status NOT NULL,
     memo text NOT NULL,
     actor text NOT NULL,
     note text,
     state payout_change_state NOT NULL DEFAULT 'requested',
     tx_hash text,
     signed_xdr text,
     source_account text,
     ledger_seq integer,
     horizon_response jsonb,
     failure_reason text,
     created_at timestamptz NOT NULL DEFAULT now(),
     submitted_at timestamptz,
     confirmed_at timestamptz,
     CONSTRAINT payout_change_memo_fits CHECK (octet_length(memo) <= ${MEMO_MAX_BYTES}),
     CONSTRAINT payout_change_hash_when_sent CHECK (state = 'requested' or state = 'failed' or (tx_hash is not null and signed_xdr is not null))
   );`,
  `CREATE UNIQUE INDEX IF NOT EXISTS payout_status_changes_tx_hash_key ON payout_status_changes (tx_hash);`,
  `CREATE UNIQUE INDEX IF NOT EXISTS payout_status_changes_open_key ON payout_status_changes (instruction_id) WHERE state in ('requested', 'submitted');`,
  `CREATE TABLE IF NOT EXISTS partner_api_keys (
     id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
     partner_name text NOT NULL,
     key_prefix text NOT NULL,
     key_hash text NOT NULL,
     created_at timestamptz NOT NULL DEFAULT now(),
     revoked_at timestamptz
   );`,
  `CREATE UNIQUE INDEX IF NOT EXISTS partner_api_keys_prefix_key ON partner_api_keys (key_prefix);`,
]

let ready: Promise<void> | null = null

/**
 * Run the DDL on a connection of its own, with server notices silenced.
 *
 * Every statement above is idempotent, so on a database that already has the
 * schema Postgres answers each one with
 * `NOTICE: relation "..." already exists, skipping` — dozens of lines that look
 * like errors in the test output but are exactly the intended no-op. `onnotice`
 * can only be set when a client is created, and the application's pool
 * (src/db/client.ts) must keep its default behaviour, so schema setup gets its
 * own short-lived client and closes it again.
 */
async function applyDdl(): Promise<void> {
  const url = process.env.DATABASE_URL
  if (!url) throw new Error('DATABASE_URL is not set — see .env.example')

  const client = postgres(url, { max: 1, onnotice: () => {} })
  try {
    for (const stmt of STATEMENTS) await client.unsafe(stmt)
  } finally {
    await client.end({ timeout: 5 })
  }
}

export function ensureSchema(): Promise<void> {
  ready ??= applyDdl()
  return ready
}

/** Years reserved for tests — never collides with another lane's real data. */
export const TEST_YEARS = ['2099', '2019'] as const

/** Wipe every trace of the tests (children follow via ON DELETE CASCADE). */
export async function cleanupTestData(): Promise<void> {
  await db.execute(sql.raw(`DELETE FROM transfer_orders WHERE reference_id ~ '^TP-(PHP|VND)-(2099|2019)'`))
  await db.execute(sql.raw(`DELETE FROM reference_counters WHERE to_char(day, 'YYYY') IN ('2099', '2019')`))
}

/** Close the pool so vitest can exit instead of hanging on an open handle. */
export async function closeDb(): Promise<void> {
  const client = (db as unknown as { $client?: { end?: (opts?: unknown) => Promise<void> } }).$client
  await client?.end?.({ timeout: 5 })
}
