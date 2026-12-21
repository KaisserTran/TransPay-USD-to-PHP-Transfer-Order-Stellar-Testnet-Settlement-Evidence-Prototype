# TransPay Phase 2 - Security Checklist (Week 1)

Scope: access control and quote expiry added before the simulated payout flow
(SOW 2, Deliverable 1). Each line says what is enforced, where, and how it was
checked.

## Accounts and roles

| # | Control | Where | Verified by |
|---|---------|-------|-------------|
| 1 | Two roles, `sender` and `operator`. One role per account. | `src/auth/roles.ts`, `users.role` enum | `auth.db.test.ts` |
| 2 | Public sign-up creates `sender` only. An operator can only be created from the command line (`pnpm user:create --role operator`). | `app/api/auth/signup/route.ts`, `scripts/create-user.ts` | code review: the route hard-codes the role |
| 3 | Passwords stored as scrypt hashes (N=16384, r=8, p=1, 16-byte salt). Never stored or logged in clear. | `src/auth/password.ts` | `password.test.ts`, `auth.db.test.ts` |
| 4 | Minimum password length 10, maximum 200 (stops one request from making scrypt work on megabytes). | `app/_lib/schemas.ts` | code review |
| 5 | Wrong email and wrong password return the same 401 and take the same time (a dummy hash is checked for unknown emails). | `src/auth/users.ts` | `auth.db.test.ts`, curl |
| 6 | Emails are normalized (trim, lower case) and unique, enforced by a DB check and a unique index. | `users` table | `auth.db.test.ts` |

## Sessions

| # | Control | Where | Verified by |
|---|---------|-------|-------------|
| 7 | Session token: 32 random bytes. The DB stores only its SHA-256, so a leaked row cannot be used as a cookie. | `src/auth/users.ts` | `auth.db.test.ts` |
| 8 | Cookie is `HttpOnly`, `SameSite=Lax`, `Secure` in production, 7-day expiry. | `app/_lib/auth.ts` | curl (cookie jar shows `#HttpOnly_`) |
| 9 | Expired sessions stop resolving; logout deletes the session row. | `src/auth/users.ts` | `auth.db.test.ts`, curl |
| 10 | Malformed cookie values are rejected before any DB query. | `app/_lib/auth.ts` | code review |

## Orders

| # | Control | Where | Verified by |
|---|---------|-------|-------------|
| 11 | Every order route requires a signed-in `sender`. Signed out: 401. Operator: 403. | `app/api/orders/**` | curl |
| 12 | An order belongs to the sender who created it. Another sender holding the same link gets 404, the same answer as a wrong link, so the response never confirms a link exists. | `app/_lib/orders.ts` (`requireOrderByToken`) | curl |
| 13 | Order links use a random 22-character base62 token, separate from the reference ID. The reference ID is sequential and is never accepted as a lookup key. | `src/domain/token.ts` (Phase 1, unchanged) | `token.test.ts` |
| 14 | Order creation is rate limited per sender: 20 per hour (env `RATE_LIMIT_ORDERS_PER_HOUR`). Over the limit: 429 with `Retry-After`. | `app/api/orders/route.ts`, `src/auth/rate-limit.ts` | curl: 20 x 201, then 429 |
| 15 | Sign-in and sign-up are rate limited per client IP: 20 per 15 minutes. | `app/api/auth/*` | curl: 20 x 401, then 429 |
| 16 | Rate-limit counts are exact under concurrency (single atomic upsert in Postgres). | `src/auth/rate-limit.ts` | `auth.db.test.ts` (10 parallel hits, 3 allowed) |

## Quote expiry

| # | Control | Where | Verified by |
|---|---------|-------|-------------|
| 17 | A quote not confirmed within 15 minutes is moved to `expired` by the worker, with an `order_events` row (actor `worker:quote-sweeper`). | `src/domain/expiry.ts`, `src/worker/index.ts` | `expiry.db.test.ts` |
| 18 | A quote confirmed in time is never expired by the sweeper; a confirm that races the sweeper wins or loses cleanly under a row lock. | `src/domain/expiry.ts` | `expiry.db.test.ts` |

## Payout instructions

| # | Control | Where | Verified by |
|---|---------|-------|-------------|
| 19 | One instruction per order and per settlement, enforced by two unique indexes. | `payout_instructions` table | `payouts.db.test.ts` (including a race) |
| 20 | No instruction from an unsettled order, an unconfirmed leg, a leg with the wrong amount, or a leg with the wrong memo. | `src/domain/payouts.ts` | `payouts.db.test.ts` |
| 21 | The instruction keeps only the masked account number (last 4 characters). | `src/domain/payouts.ts` | `payouts.db.test.ts` |

## Payout lifecycle and operator view (Week 2)

| # | Control | Where | Verified by |
|---|---------|-------|-------------|
| 22 | Only an `operator` can list payouts or ask for a status move. Signed out: 401. Sender: 403. | `app/api/operator/**` | curl |
| 23 | Moves follow `PAYOUT_TRANSITIONS` only (created > dispatched > paid / failed / returned). Anything else: 409. | `src/domain/payout-changes.ts` | `payout-changes.db.test.ts`, curl |
| 24 | One status change in flight per instruction, enforced by a partial unique index. A second request: 409. | `payout_status_changes_open_key` | `payout-changes.db.test.ts` (including a race) |
| 25 | A status only changes after its testnet transaction is confirmed on the ledger; the change and the new status commit in one DB transaction. | `src/domain/payout-changes.ts` (`confirmPayoutChange`) | `payout-changes.db.test.ts` |
| 26 | The status tx hash and signed XDR are stored before the submit; a restart resumes the same XDR and never builds a second tx. Timeouts are polled to the time bound, `tx_bad_seq` is checked against the ledger before failing. | `src/worker/payout-anchor.ts` | `payout-changes.db.test.ts` |
| 27 | Status transactions are signed by the payout account, never the treasury, under their own advisory lock, so they never compete with settlement for a sequence number. The payout key must match `CORRIDOR_PAYOUT_PUBLIC`. | `src/stellar/payout-status.ts` | code review |
| 28 | Error bodies use fixed sentences and never carry an instruction ID. | `app/_lib/http.ts` | curl |

## Public tracking page (Week 2)

| # | Control | Where | Verified by |
|---|---------|-------|-------------|
| 29 | The page shows only what the ledger already makes public plus the quote and the payout status. No recipient name, bank or account, no access token, no sender identity. | `app/_lib/payouts.ts` (`getTrackingView`) | curl: no recipient field in the HTML |
| 30 | Rate limited per client IP: 30 views per minute (env `RATE_LIMIT_TRACKING_PER_MIN`), to slow enumeration of sequential reference IDs. | `app/track/[referenceId]/page.tsx` | code review |
| 31 | Malformed and unknown reference IDs both give 404. | `app/_lib/payouts.ts` | curl |

## Partner API (keys Week 2, endpoint Week 3)

| # | Control | Where | Verified by |
|---|---------|-------|-------------|
| 32 | One key per partner, shown once, stored only as SHA-256. Constant-time comparison. Revocable. | `src/auth/api-keys.ts`, `scripts/partner-key.ts` | `api-keys.db.test.ts` |
| 33 | Missing, malformed, unknown and revoked keys get the same 401, checked before the reference ID is even parsed. | `app/_lib/auth.ts` (`requirePartner`), `app/api/partner/v1/orders/[referenceId]/route.ts` | `api-keys.db.test.ts`, `evidence/p2-d3/` |
| 35 | The partner response never carries recipient data, and is read-only: the route has GET only. | `app/api/partner/v1/orders/[referenceId]/route.ts` | `evidence/p2-d3/` (scans each response) |
| 36 | Tracking page and partner API use one ledger check. A Horizon failure gives "not checked", never a false "mismatch" or a false "consistent". | `src/verify/ledger-check.ts` | `ledger-check.test.ts` |
| 34 | Rate limited per key: 60 requests per minute (env `RATE_LIMIT_PARTNER_PER_MIN`), 429 with `Retry-After`. | `app/_lib/auth.ts`, `src/auth/rate-limit.ts` | `evidence/p2-d3/` (request 61 in one minute: 429) |

## Known gaps and decisions

- **Phase 1 orders have no owner.** They were created before login existed, so
  for those orders the link token alone still grants access, as it did in
  Phase 1. Every order created from Phase 2 on has an owner.
- **Client IP behind the proxy.** The per-IP limit uses `X-Real-IP`, then the
  last `X-Forwarded-For` entry. Confirm on the deployed host which header the
  proxy sets before relying on this limit.
- **Tracking by reference ID.** Reference IDs are sequential, so anyone can
  open any order's tracking page. This is a deliberate choice for D2: the page
  carries nothing the ledger does not already show, plus the quote and the
  payout status. The per-IP limit slows bulk scraping; it does not prevent it.
- **CSRF** relies on `SameSite=Lax` plus JSON request bodies. There is no
  separate CSRF token.
- **Not included in this prototype:** email verification, password reset,
  account lockout per email, and multi-factor sign-in. All money movement is
  on Stellar Testnet and the payout is simulated.
