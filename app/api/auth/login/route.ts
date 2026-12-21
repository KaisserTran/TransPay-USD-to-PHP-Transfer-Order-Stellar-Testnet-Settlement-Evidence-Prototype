/**
 * POST /api/auth/login - email + password, for both roles.
 *
 * A wrong email and a wrong password give the same 401 and take the same time.
 */
import { RATE_LIMITS } from '@/src/auth/rate-limit'
import { createSession, verifyCredentials } from '@/src/auth/users'
import { clientIp, enforceRateLimit, setSessionCookie } from '@/app/_lib/auth'
import { HttpError, handle, readJson } from '@/app/_lib/http'
import { credentialsSchema } from '@/app/_lib/schemas'
import type { MeResponse } from '@/app/_lib/types'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function POST(req: Request) {
  let token: string | null = null
  const res = await handle<MeResponse>(async () => {
    await enforceRateLimit(`auth:ip:${clientIp(req)}`, RATE_LIMITS.auth)
    const { email, password } = credentialsSchema.parse(await readJson(req))
    const user = await verifyCredentials(email, password)
    if (!user) throw new HttpError(401, 'invalid_credentials', 'Email or password is incorrect.')
    token = (await createSession(user.id)).token
    return { user }
  })
  if (token) setSessionCookie(res, token)
  return res
}
