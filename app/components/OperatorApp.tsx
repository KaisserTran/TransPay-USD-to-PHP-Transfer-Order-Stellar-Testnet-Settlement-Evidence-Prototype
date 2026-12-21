'use client'

/**
 * OPERATOR PAYOUT QUEUE (Phase 2, D1). Lists every simulated payout
 * instruction and lets an operator move it through created → dispatched →
 * paid / failed / returned.
 *
 * A click only REQUESTS the move. The worker sends the Testnet tx and the
 * status changes when the ledger confirms it, so the list polls while any
 * change is pending.
 */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { ApiError, api } from '@/app/_lib/api-client'
import { decimal, php } from '@/app/_lib/format'
import type { MeResponse, OperatorPayout, PayoutStatus } from '@/app/_lib/types'
import { AuthPanel } from './AuthPanel'
import { BrandMark } from './ChatApp'
import { PAYOUT_LABEL, PayoutHistory } from './PayoutHistory'

const PILL: Record<PayoutStatus, string> = {
  created: 'pill',
  dispatched: 'pill live',
  paid: 'pill ok',
  failed: 'pill bad',
  returned: 'pill bad',
}

function PayoutCard({
  payout,
  busy,
  onMove,
}: {
  payout: OperatorPayout
  busy: boolean
  onMove: (to: PayoutStatus) => void
}) {
  return (
    <div className="bubble card">
      <div className="card-head">
        <span className="mono">{payout.referenceId}</span>
        <span className={PILL[payout.status]}>{PAYOUT_LABEL[payout.status]}</span>
      </div>
      <dl>
        <div className="kv">
          <dt>Pay out</dt>
          <dd>{php(payout.phpAmount)}</dd>
        </div>
        <div className="kv">
          <dt>Settled on ledger</dt>
          <dd>{decimal(payout.settledUsd)} USDC</dd>
        </div>
        <div className="kv">
          <dt>Recipient</dt>
          <dd>
            {payout.recipientName} · {payout.recipientBankName} {payout.recipientAccountMasked}
          </dd>
        </div>
        <div className="kv">
          <dt>Settlement tx</dt>
          <dd>
            <a href={payout.settlementExplorerUrl} target="_blank" rel="noreferrer" className="mono">
              {payout.settlementTxHash.slice(0, 12)}…
            </a>
          </dd>
        </div>
      </dl>

      {payout.pending ? (
        <p className="note">
          Moving to <strong>{PAYOUT_LABEL[payout.pending.toStatus]}</strong>: waiting for the ledger.
        </p>
      ) : null}

      {payout.nextStatuses.length > 0 ? (
        <div className="actions">
          {payout.nextStatuses.map((to) => (
            <button
              key={to}
              type="button"
              className={to === 'dispatched' || to === 'paid' ? 'btn' : 'btn ghost'}
              disabled={busy}
              onClick={() => onMove(to)}
            >
              Mark {PAYOUT_LABEL[to].toLowerCase()}
            </button>
          ))}
        </div>
      ) : null}

      <PayoutHistory history={payout.history} />
    </div>
  )
}

export function OperatorApp() {
  const qc = useQueryClient()
  const [error, setError] = useState<string | null>(null)
  const meQuery = useQuery({ queryKey: ['me'], queryFn: api.me, retry: false })
  const user = meQuery.data?.user ?? null
  const isOperator = user?.role === 'operator'

  const payoutsQuery = useQuery({
    queryKey: ['operator-payouts'],
    queryFn: api.operatorPayouts,
    enabled: isOperator,
    refetchInterval: (q) => (q.state.data?.payouts.some((p) => p.pending) ? 3000 : 15000),
  })

  const moveMut = useMutation({
    mutationFn: ({ id, to }: { id: string; to: PayoutStatus }) => api.requestPayoutStatus(id, to),
    onSuccess: () => {
      setError(null)
      void qc.invalidateQueries({ queryKey: ['operator-payouts'] })
    },
    onError: (err) => {
      if (err instanceof ApiError && err.status === 401) void qc.invalidateQueries({ queryKey: ['me'] })
      setError(err instanceof ApiError ? err.body.message : 'Could not reach the server. Please try again.')
      void qc.invalidateQueries({ queryKey: ['operator-payouts'] })
    },
  })

  function signedIn(data: MeResponse) {
    qc.setQueryData(['me'], data)
  }

  async function signOut() {
    await api.logout().catch(() => undefined)
    qc.removeQueries({ queryKey: ['operator-payouts'] })
    qc.setQueryData(['me'], null)
    void qc.invalidateQueries({ queryKey: ['me'] })
  }

  const payouts = payoutsQuery.data?.payouts ?? []

  return (
    <div className="app wide">
      <div className="demo-banner">
        <strong>Simulated PHP payout — TransPay demo.</strong> No bank or e-wallet is contacted. Each
        status change is recorded as a Stellar testnet transaction.
      </div>

      <header className="header">
        <BrandMark />
        <div className="header-text">
          <div className="header-title">TransPay · Payout queue</div>
          <div className="header-sub">{isOperator ? `${payouts.length} instruction(s)` : 'Operators only'}</div>
        </div>
        {user ? (
          <button className="btn ghost" type="button" onClick={() => void signOut()} title={user.email}>
            Sign out
          </button>
        ) : null}
      </header>

      {!user ? (
        <AuthPanel
          busy={meQuery.isLoading}
          onLogin={async (email, password) => signedIn(await api.login(email, password))}
          onSignup={async (email, password) => signedIn(await api.signup(email, password))}
        />
      ) : !isOperator ? (
        <div className="composer">
          <div className="composer-hint">This screen is for operator accounts only.</div>
        </div>
      ) : (
        <div className="queue">
          {error ? <div className="error">{error}</div> : null}
          {payoutsQuery.isLoading ? <p className="note">Loading…</p> : null}
          {!payoutsQuery.isLoading && payouts.length === 0 ? (
            <p className="note">No payout instruction yet. One is created for each settled order.</p>
          ) : null}
          {payouts.map((p) => (
            <PayoutCard
              key={p.id}
              payout={p}
              busy={moveMut.isPending}
              onMove={(to) => moveMut.mutate({ id: p.id, to })}
            />
          ))}
        </div>
      )}

      <div className="footer-note">
        Demo · Stellar <strong>testnet</strong> · payouts are simulated.
      </div>
    </div>
  )
}
