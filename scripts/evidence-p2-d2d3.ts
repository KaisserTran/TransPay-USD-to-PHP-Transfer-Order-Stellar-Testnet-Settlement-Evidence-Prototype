/**
 * PHASE 2 D2 + D3 — the tracking page and the partner API, both checked against the ledger.
 *
 *   pnpm dev                 # web app, in one terminal
 *   pnpm evidence:p2-d2d3    # this script
 *
 * READ-ONLY on Stellar: Horizon GETs only, nothing is signed or submitted. It
 * creates no order, so a running worker is not a problem.
 *
 * Orders: the 10 from the newest `evidence/p2-d1/` run (pass `--refs A,B,...`
 * to choose others).
 *
 * D2 (evidence/p2-d2/<run>/)
 *   - Opens /track/<reference ID> for each order over HTTP and reads the
 *     page's own verdict (`data-ledger-check`). Target 10/10 "consistent".
 *   - Shows that a mismatch IS flagged: the same check, fed what a wrong
 *     database would hold (another order's memo, an amount 0.01 off, a tx hash
 *     that does not exist), against the real ledger. Nothing is written.
 *
 * D3 (evidence/p2-d3/<run>/)
 *   - Issues a partner key for this run, looks up the 10 orders, and checks
 *     each answer against the database and the ledger. Sample responses saved.
 *   - 5 refused requests: no key, wrong key, revoked key, unknown reference
 *     ID, over the rate limit.
 *   - The run's keys are revoked at the end. The key itself is never written.
 */
import { randomBytes } from 'node:crypto'
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { parseArgs } from 'node:util'
import { db } from '@/src/db/client'
import { issueApiKey, revokeApiKey } from '@/src/auth/api-keys'
import { RATE_LIMITS } from '@/src/auth/rate-limit'
import { checkAgainstLedger, liveHorizonReader } from '@/src/verify/ledger-check'
import type { CheckInput, LedgerCheck } from '@/src/verify/ledger-check'
import { getTrackingView } from '@/app/_lib/payouts'
import type { PartnerOrderLookup, TrackingView } from '@/app/_lib/types'
import { settlements } from '@/src/db/schema'
import { eq } from 'drizzle-orm'
import { EVIDENCE_ROOT, EvidenceRun, NO, YES, closePool, fromUnits, mdTable, rebuildIndex, shortHash, toUnits } from './evidence-lib'
import type { Column, RunManifest } from './evidence-lib'

const BASE = (process.env.EVIDENCE_BASE_URL ?? 'http://localhost:3000').replace(/\/+$/, '')
const EXPERT = (h: string) => `https://stellar.expert/explorer/testnet/tx/${h}`
const reader = liveHorizonReader()

function newestP2D1Refs(): string[] {
  const base = join(EVIDENCE_ROOT, 'p2-d1')
  if (!existsSync(base)) throw new Error('no evidence/p2-d1 run found: run `pnpm evidence:p2-d1` first, or pass --refs')
  const runs = readdirSync(base).filter((d) => existsSync(join(base, d, 'run.json'))).sort()
  const manifest = JSON.parse(readFileSync(join(base, runs.at(-1)!, 'run.json'), 'utf8')) as {
    runId: string
    orders: { referenceId: string; pass: boolean }[]
  }
  return manifest.orders.filter((o) => o.pass).map((o) => o.referenceId)
}

async function get(path: string, headers: Record<string, string> = {}) {
  const res = await fetch(`${BASE}${path}`, { headers, cache: 'no-store' })
  const text = await res.text()
  return { status: res.status, text, retryAfter: res.headers.get('retry-after') }
}

const verdictOf = (html: string) => /data-ledger-check="(\w+)"/.exec(html)?.[1] ?? 'missing'

// ─── D2 ────────────────────────────────────────────────────────────────────

async function runD2(refs: string[]): Promise<RunManifest> {
  const run = new EvidenceRun('p2-d2')
  run.log('p2d2.start', { baseUrl: BASE, refs })

  type Row = { n: number; ref: string; tx: string; memo: string; amount: string; statusTxs: string; page: string; check: LedgerCheck; pass: boolean }
  const rows: Row[] = []
  const views = new Map<string, TrackingView>()
  for (const [i, ref] of refs.entries()) {
    const page = await get(`/track/${ref}`)
    const view = await getTrackingView(ref, reader)
    if (!view?.ledgerCheck) throw new Error(`${ref}: no such order in this database`)
    views.set(ref, view)
    const check = view.ledgerCheck
    const verdict = page.status === 200 ? verdictOf(page.text) : `http_${page.status}`
    rows.push({
      n: i + 1,
      ref,
      tx: view.settlement ? `[${shortHash(view.settlement.txHash)}](${EXPERT(view.settlement.txHash)})` : '-',
      memo: check.memoOnLedger ?? '-',
      amount: check.amountOnLedger ?? '-',
      statusTxs: `${check.statusTxs.filter((s) => s.matches).length}/${check.statusTxs.length}`,
      page: verdict,
      check,
      pass: verdict === 'consistent' && check.consistent && check.statusTxs.length > 0,
    })
    run.writeJson(`ledger-check/${ref}.json`, check)
    run.log('p2d2.order', { ref, page: verdict, consistent: check.consistent, mismatches: check.mismatches })
  }

  // Mismatch demo: what the check says if the database held something the ledger does not.
  type Demo = { n: number; title: string; ref: string; expected: string; actual: string; pass: boolean }
  const demos: Demo[] = []
  const [a, b] = refs
  const legOf = async (ref: string): Promise<CheckInput> => {
    const v = views.get(ref)!
    const [leg] = await db.select().from(settlements).where(eq(settlements.txHash, v.settlement!.txHash))
    return {
      referenceId: ref,
      netUsd: v.quote.netUsd,
      leg: { txHash: leg!.txHash, amount: leg!.amount, assetCode: leg!.assetCode, assetIssuer: leg!.assetIssuer, destinationAccount: leg!.destinationAccount },
      statusTxs: [],
    }
  }
  const demo = async (n: number, title: string, ref: string, expected: string, input: CheckInput) => {
    const r = await checkAgainstLedger(input, reader)
    const actual = r.checked ? (r.mismatches.join(', ') || 'consistent') : `not checked (${r.note})`
    demos.push({ n, title, ref, expected, actual, pass: r.checked && r.mismatches.includes(expected as never) })
  }
  const ia = await legOf(a!)
  const ib = await legOf(b!)
  await demo(1, `record says reference ${a}, ledger memo is ${b}`, a!, 'memo_mismatch', { ...ib, referenceId: a! })
  const plus = fromUnits(toUnits(ia.leg!.amount, 7) + 100000n, 7)
  await demo(2, 'record says 0.01 USDC more than was paid', a!, 'amount_mismatch', { ...ia, netUsd: plus, leg: { ...ia.leg!, amount: plus } })
  await demo(3, 'record points at a tx hash that is not on the ledger', a!, 'tx_not_found', {
    ...ia,
    leg: { ...ia.leg!, txHash: randomBytes(32).toString('hex') },
  })

  const cols: Column<Row>[] = [
    { header: '#', get: (r) => r.n },
    { header: 'Reference ID', get: (r) => `[${r.ref}](${BASE}/track/${r.ref})` },
    { header: 'Settlement tx', get: (r) => r.tx },
    { header: 'Memo on ledger', get: (r) => r.memo },
    { header: 'USDC on ledger', get: (r) => r.amount },
    { header: 'Payout status txs matching', get: (r) => r.statusTxs },
    { header: 'Tracking page says', get: (r) => r.page },
    { header: 'Result', get: (r) => (r.pass ? YES : NO) },
  ]
  const demoCols: Column<Demo>[] = [
    { header: '#', get: (r) => r.n },
    { header: 'What the record says', get: (r) => r.title },
    { header: 'Expected flag', get: (r) => r.expected },
    { header: 'Check reported', get: (r) => r.actual },
    { header: 'Result', get: (r) => (r.pass ? YES : NO) },
  ]
  const ok = rows.filter((r) => r.pass).length
  const okDemo = demos.filter((d) => d.pass).length
  const headline = `${ok}/${rows.length} consistent with the ledger · ${okDemo}/${demos.length} mismatches flagged`
  const pass = ok === rows.length && rows.length === 10 && okDemo === demos.length

  run.writeCsv('p2-d2-orders.csv', cols, rows)
  run.writeText(
    'p2-d2-results.md',
    [
      '# Phase 2 D2 - tracking page checked against the ledger',
      '',
      `Run \`${run.id}\` against ${BASE}. Stellar testnet, read-only.`,
      '',
      `**${headline}** - overall ${pass ? YES : NO}`,
      '',
      '## 10 orders',
      '',
      'For each order the script opened the public tracking page and read its verdict. The page reads the settlement transaction and every payout status transaction from Horizon and compares them with the order: memo equals the reference ID, one payment of exactly the net USD in the expected asset to the payout account, and each status transaction carries its expected memo from the payout account. The full check result per order is in `ledger-check/`.',
      '',
      mdTable(cols, rows),
      '',
      '## A mismatch is flagged',
      '',
      'The same check, given a record that disagrees with the ledger. Nothing is written to the database; the input is built in memory and compared with the real testnet transaction.',
      '',
      mdTable(demoCols, demos),
      '',
    ].join('\n'),
  )
  const manifest: RunManifest = {
    deliverable: 'p2-d2',
    runId: run.id,
    startedAt: run.startedAt.toISOString(),
    finishedAt: new Date().toISOString(),
    headline,
    pass,
    baseUrl: BASE,
    orders: rows.map((r) => ({ referenceId: r.ref, page: r.page, consistent: r.check.consistent, pass: r.pass })),
    mismatchDemos: demos,
    files: [],
  }
  manifest.files = [...run.files(), run.rel(run.path('run.json'))]
  run.writeJson('run.json', manifest)
  run.log('p2d2.done', { headline, pass })
  return manifest
}

// ─── D3 ────────────────────────────────────────────────────────────────────

async function runD3(refs: string[]): Promise<RunManifest> {
  const run = new EvidenceRun('p2-d3')
  const issued = await issueApiKey(`evidence:${run.id}`)
  run.registerSecret(issued.apiKey)
  const prefixes = [issued.keyPrefix]
  run.log('p2d3.start', { baseUrl: BASE, keyPrefix: issued.keyPrefix, refs })
  const auth = { 'x-api-key': issued.apiKey }

  try {
    type Row = { n: number; ref: string; http: number; tx: string; memo: string; consistent: boolean; payout: string; changes: number; pass: boolean }
    const rows: Row[] = []
    for (const [i, ref] of refs.entries()) {
      const res = await get(`/api/partner/v1/orders/${ref}`, auth)
      const body = res.status === 200 ? (JSON.parse(res.text) as PartnerOrderLookup) : null
      const view = await getTrackingView(ref)
      run.writeText(`responses/${ref}.json`, `${res.text}\n`)
      const pass =
        res.status === 200 &&
        body !== null &&
        body.referenceId === ref &&
        body.settlement?.txHash === view?.settlement?.txHash &&
        body.ledgerCheck.checked &&
        body.ledgerCheck.consistent &&
        body.ledgerCheck.memoOnLedger === ref &&
        body.payout?.status === view?.payout?.status &&
        (body.payout?.changes.length ?? 0) === 2 &&
        !/recipient|accountNumber|bankName/i.test(res.text)
      rows.push({
        n: i + 1,
        ref,
        http: res.status,
        tx: body?.settlement ? `[${shortHash(body.settlement.txHash)}](${EXPERT(body.settlement.txHash)})` : '-',
        memo: body?.ledgerCheck.memoOnLedger ?? '-',
        consistent: Boolean(body?.ledgerCheck.consistent),
        payout: body?.payout?.status ?? '-',
        changes: body?.payout?.changes.length ?? 0,
        pass,
      })
      run.log('p2d3.lookup', { ref, http: res.status, pass })
    }

    // 5 refused requests.
    type Ref = { n: number; request: string; expected: string; actual: string; pass: boolean }
    const refused: Ref[] = []
    const refuse = async (n: number, request: string, expectedStatus: number, expectedCode: string, path: string, headers: Record<string, string>) => {
      const res = await get(path, headers)
      let code = ''
      try {
        code = (JSON.parse(res.text) as { error?: string }).error ?? ''
      } catch {
        code = 'not json'
      }
      run.writeText(`responses/refused-${n}.json`, `${res.text}\n`)
      refused.push({ n, request, expected: `${expectedStatus} ${expectedCode}`, actual: `${res.status} ${code}`, pass: res.status === expectedStatus && code === expectedCode })
    }
    const ref1 = `/api/partner/v1/orders/${refs[0]}`
    await refuse(1, 'no X-API-Key header', 401, 'invalid_api_key', ref1, {})
    await refuse(2, 'well-formed key that was never issued', 401, 'invalid_api_key', ref1, {
      'x-api-key': `tpk_${randomBytes(6).toString('hex')}_${randomBytes(32).toString('base64url')}`,
    })
    const revoked = await issueApiKey(`evidence:${run.id}:revoked`)
    run.registerSecret(revoked.apiKey)
    prefixes.push(revoked.keyPrefix)
    await revokeApiKey(revoked.keyPrefix)
    await refuse(3, 'key that was revoked', 401, 'invalid_api_key', ref1, { 'x-api-key': revoked.apiKey })
    await refuse(4, 'unknown reference ID (TP-PHP-20000101-0001)', 404, 'order_not_found', '/api/partner/v1/orders/TP-PHP-20000101-0001', auth)

    // Rate limit on a key of its own, against an unknown reference so no Horizon call is made.
    const limited = await issueApiKey(`evidence:${run.id}:rate-limit`)
    run.registerSecret(limited.apiKey)
    prefixes.push(limited.keyPrefix)
    const limit = RATE_LIMITS.partnerApi.limit
    // Fixed windows aligned to the clock: start right after a boundary so all
    // limit + 1 requests land in the same window.
    const windowMs = RATE_LIMITS.partnerApi.windowSeconds * 1000
    await new Promise((r) => setTimeout(r, windowMs - (Date.now() % windowMs) + 200))
    let allowed = 0
    for (let i = 0; i < limit; i += 1) {
      const r = await get('/api/partner/v1/orders/TP-PHP-20000101-0002', { 'x-api-key': limited.apiKey })
      if (r.status === 404) allowed += 1
    }
    const over = await get('/api/partner/v1/orders/TP-PHP-20000101-0002', { 'x-api-key': limited.apiKey })
    run.writeText('responses/refused-5.json', `${over.text}\n`)
    let overCode = ''
    try {
      overCode = (JSON.parse(over.text) as { error?: string }).error ?? ''
    } catch {
      overCode = 'not json'
    }
    refused.push({
      n: 5,
      request: `request ${limit + 1} within one minute (limit ${limit}; ${allowed} of the first ${limit} were answered normally)`,
      expected: '429 rate_limited',
      actual: `${over.status} ${overCode}${over.retryAfter ? `, Retry-After ${over.retryAfter}s` : ''}`,
      pass: allowed === limit && over.status === 429 && overCode === 'rate_limited' && Boolean(over.retryAfter),
    })

    const cols: Column<Row>[] = [
      { header: '#', get: (r) => r.n },
      { header: 'Reference ID', get: (r) => `[${r.ref}](responses/${r.ref}.json)` },
      { header: 'HTTP', get: (r) => r.http },
      { header: 'Settlement tx', get: (r) => r.tx },
      { header: 'Memo on ledger', get: (r) => r.memo },
      { header: 'Ledger check', get: (r) => (r.consistent ? 'consistent' : 'NOT consistent') },
      { header: 'Payout status', get: (r) => r.payout },
      { header: 'Status txs', get: (r) => r.changes },
      { header: 'Result', get: (r) => (r.pass ? YES : NO) },
    ]
    const refCols: Column<Ref>[] = [
      { header: '#', get: (r) => r.n },
      { header: 'Request', get: (r) => r.request },
      { header: 'Expected', get: (r) => r.expected },
      { header: 'Actual', get: (r) => r.actual },
      { header: 'Response', get: (r) => `[refused-${r.n}.json](responses/refused-${r.n}.json)` },
      { header: 'Result', get: (r) => (r.pass ? YES : NO) },
    ]
    const ok = rows.filter((r) => r.pass).length
    const okRef = refused.filter((r) => r.pass).length
    const headline = `${ok}/${rows.length} matched against the ledger · ${okRef}/5 refused`
    const pass = ok === 10 && rows.length === 10 && okRef === 5

    run.writeCsv('p2-d3-lookups.csv', cols, rows)
    run.writeCsv('p2-d3-refused.csv', refCols, refused)
    run.writeText(
      'p2-d3-results.md',
      [
        '# Phase 2 D3 - partner lookup API',
        '',
        `Run \`${run.id}\` against ${BASE}. Contract: \`docs/partner-api.openapi.yaml\`. Stellar testnet, read-only.`,
        '',
        `**${headline}** - overall ${pass ? YES : NO}`,
        '',
        '## 10 lookups',
        '',
        `A partner key was issued for this run (prefix \`${issued.keyPrefix}\`; the key itself is not stored anywhere in this pack) and revoked at the end. A lookup passes when it returns 200, the settlement transaction and payout status equal the database, the ledger check is consistent with the memo equal to the reference ID, both payout status transactions are listed, and no recipient field appears in the response. Each response is saved in \`responses/\`.`,
        '',
        mdTable(cols, rows),
        '',
        '## 5 refused requests',
        '',
        mdTable(refCols, refused),
        '',
      ].join('\n'),
    )
    const manifest: RunManifest = {
      deliverable: 'p2-d3',
      runId: run.id,
      startedAt: run.startedAt.toISOString(),
      finishedAt: new Date().toISOString(),
      headline,
      pass,
      baseUrl: BASE,
      keyPrefixes: prefixes,
      lookups: rows,
      refused,
      files: [],
    }
    manifest.files = [...run.files(), run.rel(run.path('run.json'))]
    run.writeJson('run.json', manifest)
    run.log('p2d3.done', { headline, pass })
    return manifest
  } finally {
    for (const p of prefixes) await revokeApiKey(p)
  }
}

async function main(): Promise<void> {
  const { values } = parseArgs({ options: { refs: { type: 'string' } } })
  const refs = values.refs ? values.refs.split(',').map((r) => r.trim()) : newestP2D1Refs()
  if (refs.length < 2) throw new Error('need at least 2 reference IDs')
  const ping = await fetch(`${BASE}/api/auth/me`).catch(() => null)
  if (!ping) throw new Error(`the web app is not reachable at ${BASE}: start \`pnpm dev\` first`)

  const d2 = await runD2(refs)
  const d3 = await runD3(refs)
  rebuildIndex()
  console.log(`\nD2: ${d2.headline}\nD3: ${d3.headline}`)
  if (!d2.pass || !d3.pass) process.exitCode = 1
}

main()
  .catch((err: unknown) => {
    console.error(err instanceof Error ? err.message : err)
    process.exitCode = 1
  })
  .finally(() => closePool(db))
