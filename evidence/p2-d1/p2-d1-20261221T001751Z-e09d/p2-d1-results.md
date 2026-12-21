# Phase 2 D1 - simulated PHP payout instructions

Run `p2-d1-20261221T001751Z-e09d` against http://localhost:3000. Stellar testnet. The PHP payout is simulated: no bank is contacted.

**10/10 instructions · 5/5 invalid refused · 5/5 access checks** - overall PASS

## 10 settled orders, one instruction each

Each order went through the chat flow over HTTP as a signed-in sender, was settled on the ledger by the worker code, and got exactly one payout instruction. An operator then moved each instruction through the lifecycle over HTTP; every move is a testnet transaction from the payout account with the memo `<reference ID> <code>` (DISP, PAID, FAIL, RTND). A row passes when the instruction matches the order and the settlement, and both status transactions are confirmed with the expected memo.

| # | Reference ID | USD sent | USDC settled | PHP payout | Settlement tx | Payout path | Status txs (memo code) | Result |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | TP-PHP-20261221-0001 | 12.5000000 | 12.3750000 | 699.19 | [efc5973c…d9e4445f](https://stellar.expert/explorer/testnet/tx/efc5973cb2303cb761f4a1bee8b14c934400077052fb2df5c8d40a39d9e4445f) | created > dispatched > paid | [DISP 039cea8b…25366257](https://stellar.expert/explorer/testnet/tx/039cea8b853103ce7333b68f23aed025317e6edf367e73cc61f3472f25366257)<br>[PAID 27d0b91c…89b53d1b](https://stellar.expert/explorer/testnet/tx/27d0b91cba82171d5f49076e1ce0c814156ba9e141be2ebbf24c3b8c89b53d1b) | PASS |
| 2 | TP-PHP-20261221-0002 | 15.0000000 | 14.8500000 | 839.03 | [6b2a9c26…a791264a](https://stellar.expert/explorer/testnet/tx/6b2a9c2600b22f5bb8bf5768a4b50b9bde1b283e001de540347bfc5aa791264a) | created > dispatched > paid | [DISP a7c3cffb…80529036](https://stellar.expert/explorer/testnet/tx/a7c3cffba84ff22f21935d1cf2b3d2fa793d70fa47a39e427a6895cc80529036)<br>[PAID 3a80b18e…7413f9a5](https://stellar.expert/explorer/testnet/tx/3a80b18e04b9cc8c888688add9ade566050cd8ce1b9c30ab4d0ec4ba7413f9a5) | PASS |
| 3 | TP-PHP-20261221-0003 | 18.7500000 | 18.5625000 | 1048.78 | [3c29c59b…5c207e10](https://stellar.expert/explorer/testnet/tx/3c29c59bb1d3a918e0e7706c61cc536a2cb9f942532ae7990562daec5c207e10) | created > dispatched > paid | [DISP e3f85860…6a03eb67](https://stellar.expert/explorer/testnet/tx/e3f85860634c9c89e6e8ee5ef955fd5b6fb326bee3be287466338a456a03eb67)<br>[PAID b316e39b…21e96fb4](https://stellar.expert/explorer/testnet/tx/b316e39bf873fdd009b68936282a37ff93f376a936df939a46fde4e321e96fb4) | PASS |
| 4 | TP-PHP-20261221-0004 | 20.0000000 | 19.8000000 | 1118.70 | [76b18c6f…318b908b](https://stellar.expert/explorer/testnet/tx/76b18c6f2a3a11a474fc1a84e396f71d96c982cfa9e91da3f6c9f4c8318b908b) | created > dispatched > paid | [DISP c1aa6e3e…b01b7600](https://stellar.expert/explorer/testnet/tx/c1aa6e3e92734e8c3339109304d6a58c400f08016f10d13edc91273cb01b7600)<br>[PAID d538e621…074d2c4d](https://stellar.expert/explorer/testnet/tx/d538e62193a9c5cd6427e883d7fd786f8fc67d4282e5e6fc67f77be4074d2c4d) | PASS |
| 5 | TP-PHP-20261221-0005 | 22.4000000 | 22.1760000 | 1252.94 | [47c7215d…6b6877cc](https://stellar.expert/explorer/testnet/tx/47c7215dd60d67b1f9ed4763445771250c5ae529ff77ecd0813f37ef6b6877cc) | created > dispatched > paid | [DISP 2a5e939a…e1cf836e](https://stellar.expert/explorer/testnet/tx/2a5e939ac09b532f094610d1fbe8c0c96198c51a427746ca30b63f74e1cf836e)<br>[PAID 121b6ea3…f3a17b77](https://stellar.expert/explorer/testnet/tx/121b6ea35cd0a77fd6385e439170f55f1333d92501c2bdfb94104042f3a17b77) | PASS |
| 6 | TP-PHP-20261221-0006 | 25.0000000 | 24.7500000 | 1398.38 | [64544b50…9527f823](https://stellar.expert/explorer/testnet/tx/64544b50838eee5d1ca6067e2914db7eba630fcea8ea2e0018758d5a9527f823) | created > dispatched > paid | [DISP d6b1bf13…56cd3b3a](https://stellar.expert/explorer/testnet/tx/d6b1bf13f88aa39df40debc5ea748dace5ef693794f7c8bc588dcfbf56cd3b3a)<br>[PAID 935fc99b…665d8378](https://stellar.expert/explorer/testnet/tx/935fc99b1b7590ec1a1b237693979920a86c2e86eedeee879ae759a1665d8378) | PASS |
| 7 | TP-PHP-20261221-0007 | 27.5000000 | 27.2250000 | 1538.21 | [52be31f1…403a7c66](https://stellar.expert/explorer/testnet/tx/52be31f151cde68fbbe66b86f1ec2d949c3757e3469f43c75e0e54b0403a7c66) | created > dispatched > failed | [DISP 7e1c2939…33d53854](https://stellar.expert/explorer/testnet/tx/7e1c29394fe6ed8be2f690f1b218b16f2aa19476d58faa950f12140b33d53854)<br>[FAIL 6ebbb7b8…9596e32e](https://stellar.expert/explorer/testnet/tx/6ebbb7b8fff1b9c47b6f5d05af189dca4efab878763a5b51a23b0c9f9596e32e) | PASS |
| 8 | TP-PHP-20261221-0008 | 30.0000000 | 29.7000000 | 1678.05 | [f7f3d6f7…add1fa11](https://stellar.expert/explorer/testnet/tx/f7f3d6f7953172af209abb953bc82ed896daa6200e1e9c9c66283840add1fa11) | created > dispatched > failed | [DISP f5bd8892…30fca0ee](https://stellar.expert/explorer/testnet/tx/f5bd88927ee5bd31372661090dac628b2fcc56bfe89013c590e39f2030fca0ee)<br>[FAIL 6d5d537d…f760ea2e](https://stellar.expert/explorer/testnet/tx/6d5d537d5dd4513eff1637b7fa6c04c798c36eb36f9e6b5325e8d758f760ea2e) | PASS |
| 9 | TP-PHP-20261221-0009 | 33.3300000 | 32.9967000 | 1864.31 | [2cffb9ac…e9bdd0fa](https://stellar.expert/explorer/testnet/tx/2cffb9ac58770616c6a29cfe69b63fde462d80f23dd72911d6f3567fe9bdd0fa) | created > dispatched > returned | [DISP 1de927fa…936be83b](https://stellar.expert/explorer/testnet/tx/1de927fa74a048c19dc3626fc4305b1420b73c9d5630048e77fd8dc5936be83b)<br>[RTND 81b53299…636d9736](https://stellar.expert/explorer/testnet/tx/81b532997f44c9e1cf826ab97b4de851849afdbc98b908cd376ed156636d9736) | PASS |
| 10 | TP-PHP-20261221-0010 | 36.0000000 | 35.6400000 | 2013.66 | [e4c6a375…e87dba4f](https://stellar.expert/explorer/testnet/tx/e4c6a375e2d7d3dac571e9dd941a615bfabdab37a4814bcd0c41c5ffe87dba4f) | created > dispatched > returned | [DISP d1c41d4f…2762e266](https://stellar.expert/explorer/testnet/tx/d1c41d4f973060922c81827461a668e8ab64cf39d2976805000ead0f2762e266)<br>[RTND 271253a1…ce382e01](https://stellar.expert/explorer/testnet/tx/271253a1ea45a609a146e61ae582f9f0d62904630ac991ef6ba28ebace382e01) | PASS |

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
