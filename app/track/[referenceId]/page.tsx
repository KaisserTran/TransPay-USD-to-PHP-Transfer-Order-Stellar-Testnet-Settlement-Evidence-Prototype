/**
 * /track/[referenceId] — PUBLIC tracking page v1 (SOW 2, D2).
 *
 * Shows the quote, the deposit reference, the settlement tx (memo + Stellar
 * Expert link) and the payout status with its own ledger txs. No recipient
 * data: see getTrackingView in app/_lib/payouts.ts for why this lookup by
 * reference ID is allowed at all.
 *
 * Week 3: every view also reads the settlement tx and the payout status txs
 * back from Horizon (src/verify/ledger-check.ts, the same check the partner
 * API uses) and flags anything that does not match.
 */
import { headers } from 'next/headers'
import { notFound } from 'next/navigation'
import { BrandMark } from '../../components/ChatApp'
import { PAYOUT_LABEL, PayoutHistory } from '../../components/PayoutHistory'
import { clientIp } from '@/app/_lib/auth'
import { REJECT_REASON_LABEL, STATUS_LABEL, dateTime, decimal, php, usd } from '@/app/_lib/format'
import { getTrackingView } from '@/app/_lib/payouts'
import { hitRateLimit, RATE_LIMITS } from '@/src/auth/rate-limit'
import { liveHorizonReader } from '@/src/verify/ledger-check'
import type { LedgerCheck } from '@/src/verify/ledger-check'

export const dynamic = 'force-dynamic'

function Row({ k, v }: { k: string; v: React.ReactNode }) {
  return (
    <div className="kv">
      <dt>{k}</dt>
      <dd>{v}</dd>
    </div>
  )
}

const MISMATCH_LABEL: Record<string, string> = {
  tx_not_found: 'The settlement transaction is not on the ledger.',
  tx_failed: 'The settlement transaction failed on the ledger.',
  memo_mismatch: 'The memo on the ledger is not this reference ID.',
  amount_mismatch: 'The amount on the ledger differs from the order.',
  asset_mismatch: 'The asset on the ledger differs from the order.',
  destination_mismatch: 'The payment went to a different account.',
  status_tx_mismatch: 'A payout status transaction does not match the ledger.',
}

/** The verdict a reviewer reads first. data-ledger-check is for the evidence script. */
function LedgerCheckCard({ check }: { check: LedgerCheck }) {
  const verdict = !check.checked ? 'unchecked' : check.consistent ? 'consistent' : 'mismatch'
  return (
    <div className="bubble card" data-ledger-check={verdict}>
      <div className="card-title">Ledger check</div>
      {verdict === 'consistent' ? (
        <p>
          <span className="pill ok">Matches the ledger</span>
        </p>
      ) : verdict === 'mismatch' ? (
        <>
          <p>
            <span className="pill bad">Does not match the ledger</span>
          </p>
          <ul className="history">
            {check.mismatches.map((m) => (
              <li key={m}>{MISMATCH_LABEL[m] ?? m}</li>
            ))}
          </ul>
        </>
      ) : (
        <p className="note">
          {check.note === 'no_settlement'
            ? 'Nothing to check yet: the order has no confirmed settlement.'
            : 'The ledger could not be reached just now. Reload to try again.'}
        </p>
      )}
      {check.checked ? (
        <dl>
          <Row k="Memo on the ledger" v={<span className="mono">{check.memoOnLedger ?? '—'}</span>} />
          <Row k="Amount on the ledger" v={check.amountOnLedger ? `${decimal(check.amountOnLedger)} USDC` : '—'} />
          <Row k="Ledger" v={check.ledgerSeq ?? '—'} />
          <Row
            k="Payout status txs"
            v={`${check.statusTxs.filter((s) => s.matches).length} of ${check.statusTxs.length} match`}
          />
          <Row k="Checked" v={dateTime(check.checkedAt)} />
        </dl>
      ) : null}
    </div>
  )
}

function Shell({ children, sub }: { children: React.ReactNode; sub: React.ReactNode }) {
  return (
    <main className="shell">
      <div className="app">
        <div className="demo-banner">
          <strong>TransPay demo on Stellar testnet.</strong> The PHP payout is simulated.
        </div>
        <header className="header">
          <BrandMark />
          <div className="header-text">
            <div className="header-title">TransPay · Transfer tracking</div>
            <div className="header-sub">{sub}</div>
          </div>
        </header>
        <div className="queue">{children}</div>
        <div className="footer-note">
          <a href="/track">Track another transfer</a>
        </div>
      </div>
    </main>
  )
}

export default async function TrackPage({ params }: { params: Promise<{ referenceId: string }> }) {
  const { referenceId } = await params

  const limit = await hitRateLimit(`track:ip:${clientIp({ headers: await headers() })}`, RATE_LIMITS.tracking)
  if (!limit.allowed) {
    return (
      <Shell sub="Too many lookups">
        <p className="note">Too many lookups from this network. Try again in {limit.retryAfterSeconds} seconds.</p>
      </Shell>
    )
  }

  const view = await getTrackingView(referenceId, liveHorizonReader())
  if (!view) notFound()
  const { quote, deposit, settlement, payout } = view

  return (
    <Shell
      sub={
        <>
          Reference ID <span className="mono">{view.referenceId}</span> · {STATUS_LABEL[view.status]}
        </>
      }
    >
      {view.rejectReason ? (
        <div className="error">{REJECT_REASON_LABEL[view.rejectReason] ?? view.rejectReason}</div>
      ) : null}

      {view.ledgerCheck ? <LedgerCheckCard check={view.ledgerCheck} /> : null}

      <div className="bubble card">
        <div className="card-title">Quote</div>
        <dl>
          <Row k="You send" v={usd(quote.usdAmount)} />
          <Row k="Fee" v={usd(quote.feeUsd)} />
          <Row k="Converted" v={usd(quote.netUsd)} />
          <Row k="Rate" v={quote.fxRate ? `1 USD = ${decimal(quote.fxRate, 2)} PHP` : '—'} />
          <Row k="Recipient gets" v={php(quote.phpEstimate)} />
          <Row k="Quoted at" v={dateTime(quote.quotedAt)} />
        </dl>
      </div>

      <div className="bubble card">
        <div className="card-title">Deposit (simulated)</div>
        {deposit ? (
          <dl>
            <Row k="Deposit reference" v={<span className="mono">{deposit.depositReference}</span>} />
            <Row k="Confirmed" v={dateTime(deposit.confirmedAt)} />
          </dl>
        ) : (
          <p className="note">No deposit reference issued yet.</p>
        )}
      </div>

      <div className="bubble card">
        <div className="card-title">Settlement on Stellar testnet</div>
        {settlement ? (
          <>
            <dl>
              <Row k="Status" v={settlement.status} />
              <Row k="Amount" v={`${decimal(settlement.amount)} ${settlement.assetCode}`} />
              <Row k="Memo" v={<span className="mono">{settlement.memo}</span>} />
              <Row k="Tx hash" v={<span className="mono">{settlement.txHash}</span>} />
              <Row k="Ledger" v={settlement.ledgerSeq ?? '—'} />
              <Row k="Confirmed" v={dateTime(settlement.confirmedAt)} />
            </dl>
            <a className="explorer" href={settlement.explorerUrl} target="_blank" rel="noreferrer">
              Open in Stellar Expert
            </a>
          </>
        ) : (
          <p className="note">Not settled yet.</p>
        )}
      </div>

      <div className="bubble card">
        <div className="card-title">PHP payout (simulated)</div>
        {payout ? (
          <>
            <dl>
              <Row k="Status" v={PAYOUT_LABEL[payout.status]} />
              <Row k="Amount" v={php(payout.phpAmount)} />
              <Row k="Updated" v={dateTime(payout.updatedAt)} />
            </dl>
            {payout.pending ? (
              <p className="note">Moving to {PAYOUT_LABEL[payout.pending.toStatus]}: waiting for the ledger.</p>
            ) : null}
            <PayoutHistory history={payout.history} />
          </>
        ) : (
          <p className="note">The payout instruction is created once the settlement is confirmed.</p>
        )}
      </div>
    </Shell>
  )
}
