# Check one TransPay order in 2 minutes

For a reviewer with no technical background. You need a web browser and one
reference ID, for example `TP-PHP-20261221-0001`. Nothing to install, no
account needed.

TransPay runs on the Stellar **testnet**. No real money moves, and the PHP
payout to the recipient is simulated.

## What you are checking

That what TransPay shows for an order is the same as what is recorded on the
public Stellar ledger, which TransPay cannot edit.

## Steps

**1. Open the tracking page (about 10 seconds)**

Go to `https://transpay.notedee.space/track` and type the reference ID, or open
`https://transpay.notedee.space/track/TP-PHP-20261221-0001` directly.

**2. Read the verdict (about 5 seconds)**

The first card is **Ledger check**.

- Green **Matches the ledger**: TransPay has already compared the order with the
  ledger and found no difference. Continue to step 3 to see it with your own eyes.
- Red **Does not match the ledger**: the card lists what differs. Write it down;
  the check has failed.

**3. Note two values (about 15 seconds)**

In the card **Settlement on Stellar testnet**, note:

- **Memo**: it should be exactly the reference ID.
- **Amount**: for example `12.375 USDC`.

**4. Open the transaction on Stellar Expert (about 45 seconds)**

Click **Open in Stellar Expert**. Stellar Expert is an independent public
explorer, not run by TransPay. On that page, check:

- The transaction is shown as successful.
- **Memo** shows the same reference ID as step 3.
- There is one **payment** of the same amount, in **USDC**.

**5. Check one payout status (about 30 seconds)**

Back on the tracking page, in the card **PHP payout (simulated)**, each status
change has its own transaction link. Click one. On Stellar Expert the memo is
the reference ID followed by a short code:

| Code | Meaning |
|------|---------|
| DISP | payout dispatched |
| PAID | payout paid |
| FAIL | payout failed |
| RTND | payout returned |

The code should match the status written next to the link.

**6. Done**

The order passes if the verdict was green and steps 4 and 5 showed the same
memo and amount. Total: under 2 minutes.

## If something looks wrong

- "The ledger could not be reached just now": the testnet explorer is slow or
  down. Reload the page after a few seconds.
- A Stellar Expert link shows "not found": the Stellar testnet is reset from
  time to time, which erases its history. The original transaction records are
  kept in the repository under `evidence/` (`.xdr` and `.horizon.json` files).

## Timed check record

| Date | Reviewer | Reference ID | Start | End | Duration | Result |
|------|----------|--------------|-------|-----|----------|--------|
|      |          |              |       |     |          |        |
