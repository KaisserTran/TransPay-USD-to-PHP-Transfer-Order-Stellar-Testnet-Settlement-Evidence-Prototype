/**
 * POST /api/operator/payouts/[id]/status — ask for a payout status move.
 *
 * Answers 202: the move is only REQUESTED here. The worker puts it on the
 * ledger, and the instruction's status changes once that tx is confirmed.
 */
import { requireUser } from '@/app/_lib/auth'
import { HttpError, handle, readJson } from '@/app/_lib/http'
import { getOperatorPayout } from '@/app/_lib/payouts'
import { payoutIdSchema, payoutStatusChangeSchema } from '@/app/_lib/schemas'
import type { OperatorPayoutResponse } from '@/app/_lib/types'
import { requestPayoutStatusChange } from '@/src/domain/payout-changes'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  return handle<OperatorPayoutResponse>(async () => {
    const user = await requireUser(req, 'operator')
    const parsedId = payoutIdSchema.safeParse((await ctx.params).id)
    if (!parsedId.success) throw new HttpError(404, 'payout_not_found', 'No payout instruction was found.')
    const { to, note } = payoutStatusChangeSchema.parse(await readJson(req))

    await requestPayoutStatusChange({ instructionId: parsedId.data, to, note, actor: `operator:${user.id}` })

    const payout = await getOperatorPayout(parsedId.data)
    if (!payout) throw new HttpError(404, 'payout_not_found', 'No payout instruction was found.')
    return { payout }
  }, 202)
}
