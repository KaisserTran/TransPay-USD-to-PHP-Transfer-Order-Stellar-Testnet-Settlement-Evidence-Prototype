/** GET /api/auth/me - the signed-in user, or 401. */
import { currentUser } from '@/app/_lib/auth'
import { handle, unauthorized } from '@/app/_lib/http'
import type { MeResponse } from '@/app/_lib/types'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function GET(req: Request) {
  return handle<MeResponse>(async () => {
    const user = await currentUser(req)
    if (!user) throw unauthorized()
    return { user }
  })
}
