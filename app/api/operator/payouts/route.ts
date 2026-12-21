/**
 * GET /api/operator/payouts — every simulated payout instruction with its
 * status history. Operator accounts only.
 */
import { requireUser } from '@/app/_lib/auth'
import { handle } from '@/app/_lib/http'
import { listOperatorPayouts } from '@/app/_lib/payouts'
import type { OperatorPayoutsResponse } from '@/app/_lib/types'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function GET(req: Request) {
  return handle<OperatorPayoutsResponse>(async () => {
    await requireUser(req, 'operator')
    return { payouts: await listOperatorPayouts() }
  })
}
