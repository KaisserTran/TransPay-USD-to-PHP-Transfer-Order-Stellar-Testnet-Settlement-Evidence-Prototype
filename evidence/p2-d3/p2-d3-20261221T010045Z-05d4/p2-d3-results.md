# Phase 2 D3 - partner lookup API

Run `p2-d3-20261221T010045Z-05d4` against https://transpay.notedee.space. Contract: `docs/partner-api.openapi.yaml`. Stellar testnet, read-only.

**10/10 matched against the ledger · 5/5 refused** - overall PASS

## 10 lookups

A partner key was issued for this run (prefix `19c2122a6496`; the key itself is not stored anywhere in this pack) and revoked at the end. A lookup passes when it returns 200, the settlement transaction and payout status equal the database, the ledger check is consistent with the memo equal to the reference ID, both payout status transactions are listed, and no recipient field appears in the response. Each response is saved in `responses/`.

| # | Reference ID | HTTP | Settlement tx | Memo on ledger | Ledger check | Payout status | Status txs | Result |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | [TP-PHP-20261221-0001](responses/TP-PHP-20261221-0001.json) | 200 | [02404f22…6a04bce7](https://stellar.expert/explorer/testnet/tx/02404f222ed15e471714cc61dcbc79042ff31133061c7dfef543966e6a04bce7) | TP-PHP-20261221-0001 | consistent | paid | 2 | PASS |
| 2 | [TP-PHP-20261221-0002](responses/TP-PHP-20261221-0002.json) | 200 | [dc14e53a…5b627f8f](https://stellar.expert/explorer/testnet/tx/dc14e53a7d923446510a669060e259918c3070a63e54800b68dc4d525b627f8f) | TP-PHP-20261221-0002 | consistent | paid | 2 | PASS |
| 3 | [TP-PHP-20261221-0003](responses/TP-PHP-20261221-0003.json) | 200 | [1eca289b…24c75b52](https://stellar.expert/explorer/testnet/tx/1eca289bc14d0d5a5ccca20c3331aae60122a6bf8cda4db17951b7df24c75b52) | TP-PHP-20261221-0003 | consistent | paid | 2 | PASS |
| 4 | [TP-PHP-20261221-0004](responses/TP-PHP-20261221-0004.json) | 200 | [4e2c5bdf…fd705ffe](https://stellar.expert/explorer/testnet/tx/4e2c5bdfb3cf5e7e1c0ffc0c305f3b6b9078af768200dcc281d80718fd705ffe) | TP-PHP-20261221-0004 | consistent | paid | 2 | PASS |
| 5 | [TP-PHP-20261221-0005](responses/TP-PHP-20261221-0005.json) | 200 | [60c3ca24…cce4cb9d](https://stellar.expert/explorer/testnet/tx/60c3ca244780d1f5db44e3c8071cc6d5c8b0156e9c95c4654089b96fcce4cb9d) | TP-PHP-20261221-0005 | consistent | paid | 2 | PASS |
| 6 | [TP-PHP-20261221-0006](responses/TP-PHP-20261221-0006.json) | 200 | [02f7d0bd…027468f4](https://stellar.expert/explorer/testnet/tx/02f7d0bd3f705c343869aae653f475b4c1e75521b5614f3e3eb92b7d027468f4) | TP-PHP-20261221-0006 | consistent | paid | 2 | PASS |
| 7 | [TP-PHP-20261221-0007](responses/TP-PHP-20261221-0007.json) | 200 | [984a9039…e065a8a4](https://stellar.expert/explorer/testnet/tx/984a90390865d28e8fc99d847a61450a1a1248ded9bf76861fe2186ee065a8a4) | TP-PHP-20261221-0007 | consistent | failed | 2 | PASS |
| 8 | [TP-PHP-20261221-0008](responses/TP-PHP-20261221-0008.json) | 200 | [0666315a…bfd89ee4](https://stellar.expert/explorer/testnet/tx/0666315ab27f67c605b1e909068c92960db3eaec10078d92164dbc40bfd89ee4) | TP-PHP-20261221-0008 | consistent | failed | 2 | PASS |
| 9 | [TP-PHP-20261221-0009](responses/TP-PHP-20261221-0009.json) | 200 | [e13b2437…8f3f7a41](https://stellar.expert/explorer/testnet/tx/e13b2437c7061ce4674e7a3ce59a2ec10d10401abf0b611127a05f258f3f7a41) | TP-PHP-20261221-0009 | consistent | returned | 2 | PASS |
| 10 | [TP-PHP-20261221-0010](responses/TP-PHP-20261221-0010.json) | 200 | [39d13db4…e8e15a48](https://stellar.expert/explorer/testnet/tx/39d13db443010ed59fbaaa4feb44d3780717ee35d096aae23f7daec9e8e15a48) | TP-PHP-20261221-0010 | consistent | returned | 2 | PASS |

## 5 refused requests

| # | Request | Expected | Actual | Response | Result |
| --- | --- | --- | --- | --- | --- |
| 1 | no X-API-Key header | 401 invalid_api_key | 401 invalid_api_key | [refused-1.json](responses/refused-1.json) | PASS |
| 2 | well-formed key that was never issued | 401 invalid_api_key | 401 invalid_api_key | [refused-2.json](responses/refused-2.json) | PASS |
| 3 | key that was revoked | 401 invalid_api_key | 401 invalid_api_key | [refused-3.json](responses/refused-3.json) | PASS |
| 4 | unknown reference ID (TP-PHP-20000101-0001) | 404 order_not_found | 404 order_not_found | [refused-4.json](responses/refused-4.json) | PASS |
| 5 | request 61 within one minute (limit 60; 60 of the first 60 were answered normally) | 429 rate_limited | 429 rate_limited, Retry-After 51s | [refused-5.json](responses/refused-5.json) | PASS |
