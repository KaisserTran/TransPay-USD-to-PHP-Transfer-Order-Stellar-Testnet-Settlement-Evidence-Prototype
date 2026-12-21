# Phase 2 D3 - partner lookup API

Run `p2-d3-20261221T003404Z-3924` against http://localhost:3000. Contract: `docs/partner-api.openapi.yaml`. Stellar testnet, read-only.

**10/10 matched against the ledger · 5/5 refused** - overall PASS

## 10 lookups

A partner key was issued for this run (prefix `d44a26ee6b88`; the key itself is not stored anywhere in this pack) and revoked at the end. A lookup passes when it returns 200, the settlement transaction and payout status equal the database, the ledger check is consistent with the memo equal to the reference ID, both payout status transactions are listed, and no recipient field appears in the response. Each response is saved in `responses/`.

| # | Reference ID | HTTP | Settlement tx | Memo on ledger | Ledger check | Payout status | Status txs | Result |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | [TP-PHP-20261221-0001](responses/TP-PHP-20261221-0001.json) | 200 | [efc5973c…d9e4445f](https://stellar.expert/explorer/testnet/tx/efc5973cb2303cb761f4a1bee8b14c934400077052fb2df5c8d40a39d9e4445f) | TP-PHP-20261221-0001 | consistent | paid | 2 | PASS |
| 2 | [TP-PHP-20261221-0002](responses/TP-PHP-20261221-0002.json) | 200 | [6b2a9c26…a791264a](https://stellar.expert/explorer/testnet/tx/6b2a9c2600b22f5bb8bf5768a4b50b9bde1b283e001de540347bfc5aa791264a) | TP-PHP-20261221-0002 | consistent | paid | 2 | PASS |
| 3 | [TP-PHP-20261221-0003](responses/TP-PHP-20261221-0003.json) | 200 | [3c29c59b…5c207e10](https://stellar.expert/explorer/testnet/tx/3c29c59bb1d3a918e0e7706c61cc536a2cb9f942532ae7990562daec5c207e10) | TP-PHP-20261221-0003 | consistent | paid | 2 | PASS |
| 4 | [TP-PHP-20261221-0004](responses/TP-PHP-20261221-0004.json) | 200 | [76b18c6f…318b908b](https://stellar.expert/explorer/testnet/tx/76b18c6f2a3a11a474fc1a84e396f71d96c982cfa9e91da3f6c9f4c8318b908b) | TP-PHP-20261221-0004 | consistent | paid | 2 | PASS |
| 5 | [TP-PHP-20261221-0005](responses/TP-PHP-20261221-0005.json) | 200 | [47c7215d…6b6877cc](https://stellar.expert/explorer/testnet/tx/47c7215dd60d67b1f9ed4763445771250c5ae529ff77ecd0813f37ef6b6877cc) | TP-PHP-20261221-0005 | consistent | paid | 2 | PASS |
| 6 | [TP-PHP-20261221-0006](responses/TP-PHP-20261221-0006.json) | 200 | [64544b50…9527f823](https://stellar.expert/explorer/testnet/tx/64544b50838eee5d1ca6067e2914db7eba630fcea8ea2e0018758d5a9527f823) | TP-PHP-20261221-0006 | consistent | paid | 2 | PASS |
| 7 | [TP-PHP-20261221-0007](responses/TP-PHP-20261221-0007.json) | 200 | [52be31f1…403a7c66](https://stellar.expert/explorer/testnet/tx/52be31f151cde68fbbe66b86f1ec2d949c3757e3469f43c75e0e54b0403a7c66) | TP-PHP-20261221-0007 | consistent | failed | 2 | PASS |
| 8 | [TP-PHP-20261221-0008](responses/TP-PHP-20261221-0008.json) | 200 | [f7f3d6f7…add1fa11](https://stellar.expert/explorer/testnet/tx/f7f3d6f7953172af209abb953bc82ed896daa6200e1e9c9c66283840add1fa11) | TP-PHP-20261221-0008 | consistent | failed | 2 | PASS |
| 9 | [TP-PHP-20261221-0009](responses/TP-PHP-20261221-0009.json) | 200 | [2cffb9ac…e9bdd0fa](https://stellar.expert/explorer/testnet/tx/2cffb9ac58770616c6a29cfe69b63fde462d80f23dd72911d6f3567fe9bdd0fa) | TP-PHP-20261221-0009 | consistent | returned | 2 | PASS |
| 10 | [TP-PHP-20261221-0010](responses/TP-PHP-20261221-0010.json) | 200 | [e4c6a375…e87dba4f](https://stellar.expert/explorer/testnet/tx/e4c6a375e2d7d3dac571e9dd941a615bfabdab37a4814bcd0c41c5ffe87dba4f) | TP-PHP-20261221-0010 | consistent | returned | 2 | PASS |

## 5 refused requests

| # | Request | Expected | Actual | Response | Result |
| --- | --- | --- | --- | --- | --- |
| 1 | no X-API-Key header | 401 invalid_api_key | 401 invalid_api_key | [refused-1.json](responses/refused-1.json) | PASS |
| 2 | well-formed key that was never issued | 401 invalid_api_key | 401 invalid_api_key | [refused-2.json](responses/refused-2.json) | PASS |
| 3 | key that was revoked | 401 invalid_api_key | 401 invalid_api_key | [refused-3.json](responses/refused-3.json) | PASS |
| 4 | unknown reference ID (TP-PHP-20000101-0001) | 404 order_not_found | 404 order_not_found | [refused-4.json](responses/refused-4.json) | PASS |
| 5 | request 61 within one minute (limit 60; 60 of the first 60 were answered normally) | 429 rate_limited | 429 rate_limited, Retry-After 60s | [refused-5.json](responses/refused-5.json) | PASS |
