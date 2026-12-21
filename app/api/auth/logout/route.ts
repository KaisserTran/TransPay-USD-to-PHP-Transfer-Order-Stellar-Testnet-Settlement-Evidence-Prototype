/** POST /api/auth/logout - delete the session row and clear the cookie. */
import { deleteSession } from '@/src/auth/users'
import { clearSessionCookie, readSessionToken } from '@/app/_lib/auth'
import { handle } from '@/app/_lib/http'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function POST(req: Request) {
  const res = await handle(async () => {
    const token = readSessionToken(req)
    if (token) await deleteSession(token)
    return { ok: true }
  })
  clearSessionCookie(res)
  return res
}
