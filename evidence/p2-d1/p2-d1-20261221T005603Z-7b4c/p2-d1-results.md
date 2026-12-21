# Phase 2 D1 - simulated PHP payout instructions

Run `p2-d1-20261221T005603Z-7b4c` against https://transpay.notedee.space. Stellar testnet. The PHP payout is simulated: no bank is contacted.

**10/10 instructions · 5/5 invalid refused · 5/5 access checks** - overall PASS

## 10 settled orders, one instruction each

Each order went through the chat flow over HTTP as a signed-in sender, was settled on the ledger by the worker code, and got exactly one payout instruction. An operator then moved each instruction through the lifecycle over HTTP; every move is a testnet transaction from the payout account with the memo `<reference ID> <code>` (DISP, PAID, FAIL, RTND). A row passes when the instruction matches the order and the settlement, and both status transactions are confirmed with the expected memo.

| # | Reference ID | USD sent | USDC settled | PHP payout | Settlement tx | Payout path | Status txs (memo code) | Result |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | TP-PHP-20261221-0001 | 12.5000000 | 12.3750000 | 699.19 | [02404f22…6a04bce7](https://stellar.expert/explorer/testnet/tx/02404f222ed15e471714cc61dcbc79042ff31133061c7dfef543966e6a04bce7) | created > dispatched > paid | [DISP 09d1ab77…e28c81f9](https://stellar.expert/explorer/testnet/tx/09d1ab77ab37bbc631c6f7f6c8a96644002a609a4f5956eec1a1108ae28c81f9)<br>[PAID 20adfa4a…975261b7](https://stellar.expert/explorer/testnet/tx/20adfa4a44ad870de316bba199f11d5c43e7dc03395e05831c5964fb975261b7) | PASS |
| 2 | TP-PHP-20261221-0002 | 15.0000000 | 14.8500000 | 839.03 | [dc14e53a…5b627f8f](https://stellar.expert/explorer/testnet/tx/dc14e53a7d923446510a669060e259918c3070a63e54800b68dc4d525b627f8f) | created > dispatched > paid | [DISP b4708067…c6da7d4d](https://stellar.expert/explorer/testnet/tx/b4708067bfc8b65dbfc8cf362f538b7b9e72e1b07c26c52fdbf1f8a0c6da7d4d)<br>[PAID e1c2838c…0580137d](https://stellar.expert/explorer/testnet/tx/e1c2838c7d0698adacf03434244112e6e6fa864b2de8a5d1aab6805d0580137d) | PASS |
| 3 | TP-PHP-20261221-0003 | 18.7500000 | 18.5625000 | 1048.78 | [1eca289b…24c75b52](https://stellar.expert/explorer/testnet/tx/1eca289bc14d0d5a5ccca20c3331aae60122a6bf8cda4db17951b7df24c75b52) | created > dispatched > paid | [DISP d5ba2c7b…c8c44f38](https://stellar.expert/explorer/testnet/tx/d5ba2c7b0a0aaa987ebc2217a9ec7f1f491d0959b5fd329ea71bb8adc8c44f38)<br>[PAID ac92bd9c…5082824e](https://stellar.expert/explorer/testnet/tx/ac92bd9c8d0e4bb68bdf94c39fc8d761e1db58cdc9d23426fbb0d1525082824e) | PASS |
| 4 | TP-PHP-20261221-0004 | 20.0000000 | 19.8000000 | 1118.70 | [4e2c5bdf…fd705ffe](https://stellar.expert/explorer/testnet/tx/4e2c5bdfb3cf5e7e1c0ffc0c305f3b6b9078af768200dcc281d80718fd705ffe) | created > dispatched > paid | [DISP 1eb9b3f0…f52d429a](https://stellar.expert/explorer/testnet/tx/1eb9b3f0e59956ae3647a0ed08c5d789b85d7fc183b52b14c4736de9f52d429a)<br>[PAID ea748c7b…26cdde77](https://stellar.expert/explorer/testnet/tx/ea748c7bc84be8580bd09756d36cca1b1033f373afde9f8b32764e9d26cdde77) | PASS |
| 5 | TP-PHP-20261221-0005 | 22.4000000 | 22.1760000 | 1252.94 | [60c3ca24…cce4cb9d](https://stellar.expert/explorer/testnet/tx/60c3ca244780d1f5db44e3c8071cc6d5c8b0156e9c95c4654089b96fcce4cb9d) | created > dispatched > paid | [DISP 97841d42…bd5c53b4](https://stellar.expert/explorer/testnet/tx/97841d42157a36956a0132d04ab340189a3bf5c0f02b4185ce2b1aeebd5c53b4)<br>[PAID fab7ee48…f2c95994](https://stellar.expert/explorer/testnet/tx/fab7ee48f7e004b12b741f1c689a362e3d8a6a9a03b70bcddec24319f2c95994) | PASS |
| 6 | TP-PHP-20261221-0006 | 25.0000000 | 24.7500000 | 1398.38 | [02f7d0bd…027468f4](https://stellar.expert/explorer/testnet/tx/02f7d0bd3f705c343869aae653f475b4c1e75521b5614f3e3eb92b7d027468f4) | created > dispatched > paid | [DISP 870be7ec…c3c9a977](https://stellar.expert/explorer/testnet/tx/870be7ecc52958241f5911e7130feb0094caa9251de09ce41625425fc3c9a977)<br>[PAID 14d3687d…5055de66](https://stellar.expert/explorer/testnet/tx/14d3687da5ce3cbebcfef7aab741c6d339c113a4941c1111465e4a725055de66) | PASS |
| 7 | TP-PHP-20261221-0007 | 27.5000000 | 27.2250000 | 1538.21 | [984a9039…e065a8a4](https://stellar.expert/explorer/testnet/tx/984a90390865d28e8fc99d847a61450a1a1248ded9bf76861fe2186ee065a8a4) | created > dispatched > failed | [DISP 5da62919…63064282](https://stellar.expert/explorer/testnet/tx/5da62919781e95cd03e291ea18404bdae297b9c3b3e09715c3373b8063064282)<br>[FAIL 1d11b198…8201a393](https://stellar.expert/explorer/testnet/tx/1d11b198a4593c4f23fb06bf9b8932ec838d6e246bb955fd5f3821048201a393) | PASS |
| 8 | TP-PHP-20261221-0008 | 30.0000000 | 29.7000000 | 1678.05 | [0666315a…bfd89ee4](https://stellar.expert/explorer/testnet/tx/0666315ab27f67c605b1e909068c92960db3eaec10078d92164dbc40bfd89ee4) | created > dispatched > failed | [DISP 7257e1ab…88b66061](https://stellar.expert/explorer/testnet/tx/7257e1abc90870695c3c7f12d83bc20953d269ac399fc6f15e72511a88b66061)<br>[FAIL 068ccf04…3ddca7cc](https://stellar.expert/explorer/testnet/tx/068ccf0413664a31d6901371fca3b560f832a3d96be285e674f4a0533ddca7cc) | PASS |
| 9 | TP-PHP-20261221-0009 | 33.3300000 | 32.9967000 | 1864.31 | [e13b2437…8f3f7a41](https://stellar.expert/explorer/testnet/tx/e13b2437c7061ce4674e7a3ce59a2ec10d10401abf0b611127a05f258f3f7a41) | created > dispatched > returned | [DISP 6ae670df…6012571d](https://stellar.expert/explorer/testnet/tx/6ae670df96c7b2675f4838307668ffc00efaa042ca8f5e0afa148b816012571d)<br>[RTND 0e7681df…7c31d8f0](https://stellar.expert/explorer/testnet/tx/0e7681dfcf9bfca2ae4b8e9a4d8514a29a6f9178825065fc13066a067c31d8f0) | PASS |
| 10 | TP-PHP-20261221-0010 | 36.0000000 | 35.6400000 | 2013.66 | [39d13db4…e8e15a48](https://stellar.expert/explorer/testnet/tx/39d13db443010ed59fbaaa4feb44d3780717ee35d096aae23f7daec9e8e15a48) | created > dispatched > returned | [DISP 63817992…bac55d3d](https://stellar.expert/explorer/testnet/tx/6381799288da71584e73e49debc453701ad138968d81d5f5ba040acebac55d3d)<br>[RTND 6113726f…91d32c0a](https://stellar.expert/explorer/testnet/tx/6113726f21291c5e2bb2468824d897fb77e91bcdbee565c1926ad77f91d32c0a) | PASS |

## 5 invalid cases, all refused

Cases 2, 4 and 5 change the settlement leg inside a database transaction, ask for an instruction, record the refusal, and roll the transaction back. "Stored leg unchanged" re-reads the leg afterwards.

| # | Invalid case | Reference ID | Expected refusal | Actual | Stored leg unchanged | Result |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | order not settled (awaiting deposit) | TP-PHP-20261221-0011 | settlement_not_confirmed | settlement_not_confirmed | yes | PASS |
| 2 | leg not confirmed by the ledger | TP-PHP-20261221-0008 | settlement_not_confirmed | settlement_not_confirmed | yes | PASS |
| 3 | second instruction for the same order | TP-PHP-20261221-0001 | duplicate_instruction | duplicate_instruction | yes | PASS |
| 4 | leg amount differs from net USD (+0.01) | TP-PHP-20261221-0009 | mismatched_amount | mismatched_amount | yes | PASS |
| 5 | leg memo is another reference ID | TP-PHP-20261221-0010 | mismatched_memo | mismatched_memo | yes | PASS |

## Access control

| Access check | Expected HTTP | Actual HTTP | Result |
| --- | --- | --- | --- |
| operator list without a session | 401 | 401 | PASS |
| operator list as a sender | 403 | 403 | PASS |
| create order as an operator | 403 | 403 | PASS |
| operator moves a paid payout back to dispatched | 409 | 409 | PASS |
| sender asks for a payout status move | 403 | 403 | PASS |

Raw Horizon JSON and signed XDR of every status transaction are in `tx/`.
