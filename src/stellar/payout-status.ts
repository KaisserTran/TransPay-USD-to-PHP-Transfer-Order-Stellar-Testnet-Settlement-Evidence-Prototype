/**
 * PAYOUT STATUS TX (Phase 2) — one Testnet transaction per payout status change.
 *
 * Signed by the PAYOUT account (the PHP-side float), never the treasury: the
 * treasury's sequence number belongs to settlement alone, and sharing it would
 * reintroduce the tx_bad_seq race the worker is built around.
 *
 * The tx is a 0.0000001 XLM payment from payout to treasury with the memo
 * `<reference ID> <code>`. No USDC moves; the payment exists only so the
 * status change has a public, timestamped record on the ledger that anyone can
 * look up by memo.
 *
 * Deliberately NOT exported from the `@/src/stellar` barrel: settlement must
 * keep working on an environment that has no CORRIDOR_PAYOUT_SECRET.
 */
import { Account, Asset, BASE_FEE, Keypair, Memo, Operation, TransactionBuilder } from '@stellar/stellar-sdk'
import { NETWORK_PASSPHRASE, TIMEBOUNDS_SEC, horizonServer } from './config'
import { PAYOUT_PUBLIC, TREASURY_PUBLIC } from './accounts'
import { assertMemoFits } from './settlement'

const SECRET_KEY_RE = /^S[A-Z2-7]{55}$/
const FEE_STROOPS = String(Number(BASE_FEE) * 10)
/** The smallest XLM amount. The payment is a carrier for the memo, nothing more. */
export const STATUS_TX_AMOUNT = '0.0000001'

function loadPayoutKeypair(): Keypair {
  const secret = process.env.CORRIDOR_PAYOUT_SECRET?.trim()
  if (!secret) {
    throw new Error('CORRIDOR_PAYOUT_SECRET is not set — payout status transactions are disabled. See .env.example.')
  }
  // Never put the secret's value into an error message.
  if (!SECRET_KEY_RE.test(secret)) {
    throw new Error('CORRIDOR_PAYOUT_SECRET has the wrong format — it must be an S... secret seed (56 base32 characters).')
  }
  let kp: Keypair
  try {
    kp = Keypair.fromSecret(secret)
  } catch {
    throw new Error('CORRIDOR_PAYOUT_SECRET could not be parsed (bad checksum?). The value has been withheld from the log.')
  }
  if (kp.publicKey() !== PAYOUT_PUBLIC) {
    throw new Error('CORRIDOR_PAYOUT_SECRET does not belong to CORRIDOR_PAYOUT_PUBLIC — refusing to sign from another account.')
  }
  return kp
}

const payoutKeypair = loadPayoutKeypair()

export interface BuildStatusTxParams {
  memo: string
  timeboundsSec?: number
  /** The payout account's CURRENT sequence, to build offline. Omitted ⇒ read from Horizon. */
  accountSequence?: string
}

export interface BuiltStatusTx {
  txHash: string
  signedXdr: string
  source: string
  memo: string
  maxTimeSec: number
  deadlineMs: number
}

/** Build → sign → hash. Does NOT submit. The caller writes txHash + signedXdr to the DB first. */
export async function buildPayoutStatusTx(params: BuildStatusTxParams): Promise<BuiltStatusTx> {
  const memo = assertMemoFits(params.memo)
  const timeboundsSec = params.timeboundsSec ?? TIMEBOUNDS_SEC
  const account = params.accountSequence
    ? new Account(PAYOUT_PUBLIC, params.accountSequence)
    : await horizonServer.loadAccount(PAYOUT_PUBLIC)
  const maxTimeSec = Math.floor(Date.now() / 1000) + timeboundsSec

  const tx = new TransactionBuilder(account, {
    fee: FEE_STROOPS,
    networkPassphrase: NETWORK_PASSPHRASE,
    memo: Memo.text(memo),
  })
    .addOperation(Operation.payment({ destination: TREASURY_PUBLIC, asset: Asset.native(), amount: STATUS_TX_AMOUNT }))
    .setTimebounds(0, maxTimeSec)
    .build()

  tx.sign(payoutKeypair)

  return {
    txHash: tx.hash().toString('hex'),
    signedXdr: tx.toXDR(),
    source: PAYOUT_PUBLIC,
    memo,
    maxTimeSec,
    deadlineMs: maxTimeSec * 1000,
  }
}
