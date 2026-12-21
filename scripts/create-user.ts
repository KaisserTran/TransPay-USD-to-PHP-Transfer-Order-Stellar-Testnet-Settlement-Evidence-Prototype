/**
 * Create an account from the command line. The ONLY way to create an operator.
 *
 *   pnpm user:create --email ops@example.com --role operator
 *
 * The password is read from NEW_USER_PASSWORD. If that is unset, a random one
 * is generated and printed once to this terminal; it is stored only as a
 * scrypt hash and cannot be recovered later.
 */
import 'dotenv/config'
import { randomBytes } from 'node:crypto'
import { parseArgs } from 'node:util'
import { MIN_PASSWORD_LENGTH } from '@/src/auth/password'
import { USER_ROLES } from '@/src/auth/roles'
import type { UserRole } from '@/src/auth/roles'
import { EmailTakenError, createUser } from '@/src/auth/users'

async function main(): Promise<void> {
  const { values } = parseArgs({
    options: { email: { type: 'string' }, role: { type: 'string', default: 'operator' } },
  })
  const email = values.email?.trim()
  const role = values.role as UserRole
  if (!email || !email.includes('@')) throw new Error('--email is required')
  if (!USER_ROLES.includes(role)) throw new Error(`--role must be one of: ${USER_ROLES.join(', ')}`)

  const fromEnv = process.env.NEW_USER_PASSWORD
  const password = fromEnv ?? randomBytes(12).toString('base64url')
  if (password.length < MIN_PASSWORD_LENGTH) {
    throw new Error(`NEW_USER_PASSWORD must be at least ${MIN_PASSWORD_LENGTH} characters`)
  }

  try {
    const user = await createUser({ email, password, role })
    console.log(`created ${user.role} ${user.email}`)
    if (!fromEnv) console.log(`password (shown once): ${password}`)
  } catch (e) {
    if (e instanceof EmailTakenError) throw new Error(`${email} already has an account`)
    throw e
  }
}

main().then(
  () => process.exit(0),
  (err: unknown) => {
    console.error(err instanceof Error ? err.message : err)
    process.exit(1)
  },
)
