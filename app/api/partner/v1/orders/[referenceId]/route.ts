/**
 * GET /api/partner/v1/orders/[referenceId] — read-only partner lookup (SOW 2, D3).
 * Contract: docs/partner-api.openapi.yaml.
 *
 * Order of checks: API key, then the per-key rate limit, then the reference
 * format, then the lookup. A request with no valid key learns nothing, not
 * even whether a reference ID is well formed.
 *
 * The ledger check is the same function the public tracking page runs. The
 * response never carries recipient data.
 */
import { requirePartner } from '@/app/_lib/auth'
import { HttpError, handle } from '@/app/_lib/http'
import { getTrackingView } from '@/app/_lib/payouts'
import { stellarExpertTxUrl } from '@/app/_lib/orders'
import type { PartnerOrderLookup } from '@/app/_lib/types'
import { REFERENCE_ID_PATTERN } from '@/src/domain/types'
import { liveHorizonReader } from '@/src/verify/ledger-check'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function GET(req: Request, ctx: { params: Promise<{ referenceId: string }> }) {
  return handle<PartnerOrderLookup>(async () => {
    await requirePartner(req)
    const { referenceId } = await ctx.params
    if (!REFERENCE_ID_PATTERN.test(referenceId)) {
      throw new HttpError(400, 'invalid_reference', 'The reference ID is not valid.')
    }
    const view = await getTrackingView(referenceId, liveHorizonReader())
    if (!view || !view.ledgerCheck) {
      throw new HttpError(404, 'order_not_found', 'No transfer was found for this reference ID.')
    }
    const { quote } = view
    return {
      referenceId: view.referenceId,
      status: view.status,
      rejectReason: view.rejectReason,
      quote: {
        usdAmount: quote.usdAmount,
        feeUsd: quote.feeUsd,
        netUsd: quote.netUsd,
        fxRate: quote.fxRate,
        phpEstimate: quote.phpEstimate,
      },
      settlement: view.settlement,
      ledgerCheck: view.ledgerCheck,
      payout: view.payout
        ? {
            status: view.payout.status,
            phpAmount: view.payout.phpAmount,
            updatedAt: view.payout.updatedAt,
            changes: view.payout.history
              .filter((c) => c.state === 'confirmed' && c.txHash)
              .reverse()
              .map((c) => ({
                from: c.fromStatus,
                to: c.toStatus,
                memo: c.memo,
                txHash: c.txHash!,
                ledgerSeq: c.ledgerSeq,
                confirmedAt: c.confirmedAt,
                explorerUrl: stellarExpertTxUrl(c.txHash!),
              })),
          }
        : null,
    }
  })
}
