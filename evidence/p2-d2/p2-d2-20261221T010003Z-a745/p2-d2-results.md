# Phase 2 D2 - tracking page checked against the ledger

Run `p2-d2-20261221T010003Z-a745` against https://transpay.notedee.space. Stellar testnet, read-only.

**10/10 consistent with the ledger · 3/3 mismatches flagged** - overall PASS

## 10 orders

For each order the script opened the public tracking page and read its verdict. The page reads the settlement transaction and every payout status transaction from Horizon and compares them with the order: memo equals the reference ID, one payment of exactly the net USD in the expected asset to the payout account, and each status transaction carries its expected memo from the payout account. The full check result per order is in `ledger-check/`.

| # | Reference ID | Settlement tx | Memo on ledger | USDC on ledger | Payout status txs matching | Tracking page says | Result |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | [TP-PHP-20261221-0001](https://transpay.notedee.space/track/TP-PHP-20261221-0001) | [02404f22…6a04bce7](https://stellar.expert/explorer/testnet/tx/02404f222ed15e471714cc61dcbc79042ff31133061c7dfef543966e6a04bce7) | TP-PHP-20261221-0001 | 12.3750000 | 2/2 | consistent | PASS |
| 2 | [TP-PHP-20261221-0002](https://transpay.notedee.space/track/TP-PHP-20261221-0002) | [dc14e53a…5b627f8f](https://stellar.expert/explorer/testnet/tx/dc14e53a7d923446510a669060e259918c3070a63e54800b68dc4d525b627f8f) | TP-PHP-20261221-0002 | 14.8500000 | 2/2 | consistent | PASS |
| 3 | [TP-PHP-20261221-0003](https://transpay.notedee.space/track/TP-PHP-20261221-0003) | [1eca289b…24c75b52](https://stellar.expert/explorer/testnet/tx/1eca289bc14d0d5a5ccca20c3331aae60122a6bf8cda4db17951b7df24c75b52) | TP-PHP-20261221-0003 | 18.5625000 | 2/2 | consistent | PASS |
| 4 | [TP-PHP-20261221-0004](https://transpay.notedee.space/track/TP-PHP-20261221-0004) | [4e2c5bdf…fd705ffe](https://stellar.expert/explorer/testnet/tx/4e2c5bdfb3cf5e7e1c0ffc0c305f3b6b9078af768200dcc281d80718fd705ffe) | TP-PHP-20261221-0004 | 19.8000000 | 2/2 | consistent | PASS |
| 5 | [TP-PHP-20261221-0005](https://transpay.notedee.space/track/TP-PHP-20261221-0005) | [60c3ca24…cce4cb9d](https://stellar.expert/explorer/testnet/tx/60c3ca244780d1f5db44e3c8071cc6d5c8b0156e9c95c4654089b96fcce4cb9d) | TP-PHP-20261221-0005 | 22.1760000 | 2/2 | consistent | PASS |
| 6 | [TP-PHP-20261221-0006](https://transpay.notedee.space/track/TP-PHP-20261221-0006) | [02f7d0bd…027468f4](https://stellar.expert/explorer/testnet/tx/02f7d0bd3f705c343869aae653f475b4c1e75521b5614f3e3eb92b7d027468f4) | TP-PHP-20261221-0006 | 24.7500000 | 2/2 | consistent | PASS |
| 7 | [TP-PHP-20261221-0007](https://transpay.notedee.space/track/TP-PHP-20261221-0007) | [984a9039…e065a8a4](https://stellar.expert/explorer/testnet/tx/984a90390865d28e8fc99d847a61450a1a1248ded9bf76861fe2186ee065a8a4) | TP-PHP-20261221-0007 | 27.2250000 | 2/2 | consistent | PASS |
| 8 | [TP-PHP-20261221-0008](https://transpay.notedee.space/track/TP-PHP-20261221-0008) | [0666315a…bfd89ee4](https://stellar.expert/explorer/testnet/tx/0666315ab27f67c605b1e909068c92960db3eaec10078d92164dbc40bfd89ee4) | TP-PHP-20261221-0008 | 29.7000000 | 2/2 | consistent | PASS |
| 9 | [TP-PHP-20261221-0009](https://transpay.notedee.space/track/TP-PHP-20261221-0009) | [e13b2437…8f3f7a41](https://stellar.expert/explorer/testnet/tx/e13b2437c7061ce4674e7a3ce59a2ec10d10401abf0b611127a05f258f3f7a41) | TP-PHP-20261221-0009 | 32.9967000 | 2/2 | consistent | PASS |
| 10 | [TP-PHP-20261221-0010](https://transpay.notedee.space/track/TP-PHP-20261221-0010) | [39d13db4…e8e15a48](https://stellar.expert/explorer/testnet/tx/39d13db443010ed59fbaaa4feb44d3780717ee35d096aae23f7daec9e8e15a48) | TP-PHP-20261221-0010 | 35.6400000 | 2/2 | consistent | PASS |

## A mismatch is flagged

The same check, given a record that disagrees with the ledger. Nothing is written to the database; the input is built in memory and compared with the real testnet transaction.

| # | What the record says | Expected flag | Check reported | Result |
| --- | --- | --- | --- | --- |
| 1 | record says reference TP-PHP-20261221-0001, ledger memo is TP-PHP-20261221-0002 | memo_mismatch | memo_mismatch | PASS |
| 2 | record says 0.01 USDC more than was paid | amount_mismatch | amount_mismatch | PASS |
| 3 | record points at a tx hash that is not on the ledger | tx_not_found | tx_not_found | PASS |
