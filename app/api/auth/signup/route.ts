/**
 * POST /api/auth/signup - create a SENDER account and sign it in.
 *
 * There is no way to create an operator here: operators are created from the
 * command line only (scripts/create-user.ts).
 */
import { RATE_LIMITS } from '@/src/auth/rate-limit'
import { EmailTakenError, createSession, createUser } from '@/src/auth/users'
import { clientIp, enforceRateLimit, setSessionCookie } from '@/app/_lib/auth'
import { HttpError, handle, readJson } from '@/app/_lib/http'
import { signupSchema } from '@/app/_lib/schemas'
import type { MeResponse } from '@/app/_lib/types'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function POST(req: Request) {
  let token: string | null = null
  const res = await handle<MeResponse>(async () => {
    await enforceRateLimit(`auth:ip:${clientIp(req)}`, RATE_LIMITS.auth)
    const { email, password } = signupSchema.parse(await readJson(req))
    try {
      const user = await createUser({ email, password, role: 'sender' })
      token = (await createSession(user.id)).token
      return { user }
    } catch (e) {
      if (e instanceof EmailTakenError) {
        throw new HttpError(409, 'email_taken', 'An account with this email already exists. Please sign in.')
      }
      throw e
    }
  }, 201)
  if (token) setSessionCookie(res, token)
  return res
}
