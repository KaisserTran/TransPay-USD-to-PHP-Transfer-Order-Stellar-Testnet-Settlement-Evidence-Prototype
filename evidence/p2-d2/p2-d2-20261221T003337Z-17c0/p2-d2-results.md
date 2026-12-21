# Phase 2 D2 - tracking page checked against the ledger

Run `p2-d2-20261221T003337Z-17c0` against http://localhost:3000. Stellar testnet, read-only.

**10/10 consistent with the ledger · 3/3 mismatches flagged** - overall PASS

## 10 orders

For each order the script opened the public tracking page and read its verdict. The page reads the settlement transaction and every payout status transaction from Horizon and compares them with the order: memo equals the reference ID, one payment of exactly the net USD in the expected asset to the payout account, and each status transaction carries its expected memo from the payout account. The full check result per order is in `ledger-check/`.

| # | Reference ID | Settlement tx | Memo on ledger | USDC on ledger | Payout status txs matching | Tracking page says | Result |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | [TP-PHP-20261221-0001](http://localhost:3000/track/TP-PHP-20261221-0001) | [efc5973c…d9e4445f](https://stellar.expert/explorer/testnet/tx/efc5973cb2303cb761f4a1bee8b14c934400077052fb2df5c8d40a39d9e4445f) | TP-PHP-20261221-0001 | 12.3750000 | 2/2 | consistent | PASS |
| 2 | [TP-PHP-20261221-0002](http://localhost:3000/track/TP-PHP-20261221-0002) | [6b2a9c26…a791264a](https://stellar.expert/explorer/testnet/tx/6b2a9c2600b22f5bb8bf5768a4b50b9bde1b283e001de540347bfc5aa791264a) | TP-PHP-20261221-0002 | 14.8500000 | 2/2 | consistent | PASS |
| 3 | [TP-PHP-20261221-0003](http://localhost:3000/track/TP-PHP-20261221-0003) | [3c29c59b…5c207e10](https://stellar.expert/explorer/testnet/tx/3c29c59bb1d3a918e0e7706c61cc536a2cb9f942532ae7990562daec5c207e10) | TP-PHP-20261221-0003 | 18.5625000 | 2/2 | consistent | PASS |
| 4 | [TP-PHP-20261221-0004](http://localhost:3000/track/TP-PHP-20261221-0004) | [76b18c6f…318b908b](https://stellar.expert/explorer/testnet/tx/76b18c6f2a3a11a474fc1a84e396f71d96c982cfa9e91da3f6c9f4c8318b908b) | TP-PHP-20261221-0004 | 19.8000000 | 2/2 | consistent | PASS |
| 5 | [TP-PHP-20261221-0005](http://localhost:3000/track/TP-PHP-20261221-0005) | [47c7215d…6b6877cc](https://stellar.expert/explorer/testnet/tx/47c7215dd60d67b1f9ed4763445771250c5ae529ff77ecd0813f37ef6b6877cc) | TP-PHP-20261221-0005 | 22.1760000 | 2/2 | consistent | PASS |
| 6 | [TP-PHP-20261221-0006](http://localhost:3000/track/TP-PHP-20261221-0006) | [64544b50…9527f823](https://stellar.expert/explorer/testnet/tx/64544b50838eee5d1ca6067e2914db7eba630fcea8ea2e0018758d5a9527f823) | TP-PHP-20261221-0006 | 24.7500000 | 2/2 | consistent | PASS |
| 7 | [TP-PHP-20261221-0007](http://localhost:3000/track/TP-PHP-20261221-0007) | [52be31f1…403a7c66](https://stellar.expert/explorer/testnet/tx/52be31f151cde68fbbe66b86f1ec2d949c3757e3469f43c75e0e54b0403a7c66) | TP-PHP-20261221-0007 | 27.2250000 | 2/2 | consistent | PASS |
| 8 | [TP-PHP-20261221-0008](http://localhost:3000/track/TP-PHP-20261221-0008) | [f7f3d6f7…add1fa11](https://stellar.expert/explorer/testnet/tx/f7f3d6f7953172af209abb953bc82ed896daa6200e1e9c9c66283840add1fa11) | TP-PHP-20261221-0008 | 29.7000000 | 2/2 | consistent | PASS |
| 9 | [TP-PHP-20261221-0009](http://localhost:3000/track/TP-PHP-20261221-0009) | [2cffb9ac…e9bdd0fa](https://stellar.expert/explorer/testnet/tx/2cffb9ac58770616c6a29cfe69b63fde462d80f23dd72911d6f3567fe9bdd0fa) | TP-PHP-20261221-0009 | 32.9967000 | 2/2 | consistent | PASS |
| 10 | [TP-PHP-20261221-0010](http://localhost:3000/track/TP-PHP-20261221-0010) | [e4c6a375…e87dba4f](https://stellar.expert/explorer/testnet/tx/e4c6a375e2d7d3dac571e9dd941a615bfabdab37a4814bcd0c41c5ffe87dba4f) | TP-PHP-20261221-0010 | 35.6400000 | 2/2 | consistent | PASS |

## A mismatch is flagged

The same check, given a record that disagrees with the ledger. Nothing is written to the database; the input is built in memory and compared with the real testnet transaction.

| # | What the record says | Expected flag | Check reported | Result |
| --- | --- | --- | --- | --- |
| 1 | record says reference TP-PHP-20261221-0001, ledger memo is TP-PHP-20261221-0002 | memo_mismatch | memo_mismatch | PASS |
| 2 | record says 0.01 USDC more than was paid | amount_mismatch | amount_mismatch | PASS |
| 3 | record points at a tx hash that is not on the ledger | tx_not_found | tx_not_found | PASS |
