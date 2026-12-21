/**
 * The status changes of one payout, newest first, each with its Testnet tx.
 * Shared by the operator queue and the public tracking page; renders no
 * recipient data.
 */
import { dateTime } from '@/app/_lib/format'
import type { PayoutChangeView } from '@/app/_lib/types'

export const PAYOUT_LABEL: Record<string, string> = {
  created: 'Created',
  dispatched: 'Dispatched',
  paid: 'Paid',
  failed: 'Failed',
  returned: 'Returned',
}

const STATE_LABEL: Record<string, string> = {
  requested: 'waiting to be sent to the ledger',
  submitted: 'sent, waiting for the ledger',
  confirmed: 'confirmed on the ledger',
  failed: 'did not reach the ledger',
}

export function PayoutHistory({ history }: { history: PayoutChangeView[] }) {
  if (history.length === 0) return <p className="note">No status change yet.</p>
  return (
    <ul className="history">
      {history.map((c) => (
        <li key={`${c.createdAt}-${c.toStatus}`}>
          {PAYOUT_LABEL[c.fromStatus]} → <strong>{PAYOUT_LABEL[c.toStatus]}</strong>, {STATE_LABEL[c.state]}
          {c.confirmedAt ? ` · ${dateTime(c.confirmedAt)}` : ''}
          <br />
          memo <span className="mono">{c.memo}</span>
          {c.explorerUrl ? (
            <>
              {' · '}
              <a href={c.explorerUrl} target="_blank" rel="noreferrer">
                tx {c.txHash?.slice(0, 10)}…
              </a>
            </>
          ) : null}
        </li>
      ))}
    </ul>
  )
}
