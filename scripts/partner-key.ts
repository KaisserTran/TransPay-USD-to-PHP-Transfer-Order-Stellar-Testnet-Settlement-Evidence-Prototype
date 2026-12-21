/**
 * Issue or revoke a partner API key (Phase 2, D3).
 *
 *   pnpm partner:key --issue "Partner name"
 *   pnpm partner:key --revoke <key prefix>
 *
 * An issued key is printed ONCE to this terminal and stored only as a SHA-256
 * hash. Hand it to the partner over a private channel; it cannot be shown again.
 */
import 'dotenv/config'
import { parseArgs } from 'node:util'
import { issueApiKey, revokeApiKey } from '@/src/auth/api-keys'

async function main(): Promise<void> {
  const { values } = parseArgs({ options: { issue: { type: 'string' }, revoke: { type: 'string' } } })
  if (values.issue) {
    const key = await issueApiKey(values.issue)
    console.log(`issued key ${key.keyPrefix} for ${key.partnerName}`)
    console.log(`api key (shown once): ${key.apiKey}`)
    return
  }
  if (values.revoke) {
    console.log((await revokeApiKey(values.revoke)) ? `revoked ${values.revoke}` : `no active key ${values.revoke}`)
    return
  }
  throw new Error('use --issue "<partner name>" or --revoke <key prefix>')
}

main().then(
  () => process.exit(0),
  (err: unknown) => {
    console.error(err instanceof Error ? err.message : err)
    process.exit(1)
  },
)
