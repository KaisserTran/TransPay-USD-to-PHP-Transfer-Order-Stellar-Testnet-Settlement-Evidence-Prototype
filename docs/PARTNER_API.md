# TransPay Partner Lookup API

Read-only lookup of one transfer by its reference ID. Built for a payout
partner who needs to confirm, before paying out, that a transfer really
settled on the ledger.

- Machine-readable contract: [`partner-api.openapi.yaml`](partner-api.openapi.yaml) (OpenAPI 3.1)
- Test results and saved responses: newest `evidence/p2-d3/` run, linked from [`evidence/INDEX.md`](../evidence/INDEX.md)

Prototype scope: Stellar **testnet** only, and the PHP payout is simulated.

## 1. Get a key

Keys are issued per partner by the TransPay operator:

```
pnpm partner:key --issue "Partner name"
```

The key is printed once, in the form `tpk_<12 hex>_<43 characters>`. TransPay
stores only its SHA-256 hash, so a lost key cannot be recovered, only replaced.
To revoke one:

```
pnpm partner:key --revoke <12 hex prefix>
```

## 2. Make a request

```
curl -H "X-API-Key: tpk_..." \
  https://<app host>/api/partner/v1/orders/TP-PHP-20261221-0001
```

There is one endpoint: `GET /api/partner/v1/orders/{referenceId}`. It never
changes anything.

## 3. Read the answer

The parts a partner acts on:

| Field | Meaning |
|-------|---------|
| `status` | Order status. `settled` means the USDC settlement is confirmed on the ledger. |
| `settlement.txHash`, `settlement.explorerUrl` | The settlement transaction and its public Stellar Expert page. |
| `ledgerCheck.consistent` | `true` when the transaction read back from the ledger at request time matches the order: memo equals the reference ID, one payment of exactly `quote.netUsd` in the expected asset to the payout account, and every payout status transaction carries its expected memo. |
| `ledgerCheck.mismatches` | What did not match, when `consistent` is `false`. |
| `ledgerCheck.checked` | `false` when there was nothing to check yet (`note: no_settlement`) or the ledger could not be reached (`note: horizon_unreachable`). A network problem is never reported as a mismatch. |
| `payout.status` | Simulated payout status: `created`, `dispatched`, `paid`, `failed` or `returned`. |
| `payout.changes` | Each status change confirmed on the ledger, oldest first, with its transaction. Memo codes: DISP, PAID, FAIL, RTND. |

Amounts are decimal strings, never floating-point numbers, so they compare
exactly with the ledger.

The response never contains the recipient's name, bank or account number.

Shortened example:

```json
{
  "referenceId": "TP-PHP-20261221-0001",
  "status": "settled",
  "quote": { "usdAmount": "12.5000000", "feeUsd": "0.1250000", "netUsd": "12.3750000", "fxRate": "56.5000000", "phpEstimate": "699.19" },
  "settlement": { "txHash": "efc5...445f", "status": "confirmed", "memo": "TP-PHP-20261221-0001", "amount": "12.3750000", "assetCode": "USDC" },
  "ledgerCheck": { "checked": true, "consistent": true, "memoOnLedger": "TP-PHP-20261221-0001", "amountOnLedger": "12.3750000", "mismatches": [] },
  "payout": { "status": "paid", "changes": [ { "from": "created", "to": "dispatched", "memo": "TP-PHP-20261221-0001 DISP" }, { "from": "dispatched", "to": "paid", "memo": "TP-PHP-20261221-0001 PAID" } ] }
}
```

## 4. Errors

Every error body is `{ "error": "<code>", "message": "<fixed sentence>" }`.

| HTTP | `error` | When |
|------|---------|------|
| 400 | `invalid_reference` | The reference ID is not in the form `TP-PHP-YYYYMMDD-NNNN`. |
| 401 | `invalid_api_key` | The key is missing, malformed, unknown or revoked. All four get the same answer. |
| 404 | `order_not_found` | No transfer has this reference ID. |
| 429 | `rate_limited` | Over the limit for this key. Wait for the `Retry-After` seconds. |
| 500 | `internal_error` | Unexpected. The body never carries internal details. |

The key is checked first, then the rate limit, then the reference ID. A
request without a valid key learns nothing about any reference ID.

## 5. Limits

60 requests per minute per key by default (`RATE_LIMIT_PARTNER_PER_MIN` on the
server). Each successful lookup reads the ledger, so it takes up to a few
seconds.
