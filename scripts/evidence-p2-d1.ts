/**
 * PHASE 2 D1 — SIMULATED PHP PAYOUT INSTRUCTIONS: 10 settled orders, 5 invalid cases.
 *
 *   pnpm dev                # web app, in one terminal
 *   pnpm evidence:p2-d1     # this script, in another. `pnpm worker` must be STOPPED.
 *
 * Touches Stellar TESTNET: 10 USDC settlements from the treasury, then 20 payout
 * status transactions from the payout account (each 0.0000001 XLM, memo
 * `<reference ID> <code>`).
 *
 * What runs where:
 *   - Every sender and operator step goes over HTTP, signed in, exactly as the
 *     browser does: create order, confirm quote, recipient, deposit reference,
 *     confirm deposit; operator status moves. So access control is exercised too.
 *   - Settlement calls the worker's own `settleOnce` with the live Stellar port,
 *     one order at a time, for THIS run's orders only.
 *   - Instructions come from `createPayoutInstruction`, one per settled order.
 *   - Status txs go through the worker's own `anchorPayoutChanges`.
 *
 * The 5 invalid cases:
 *   1. unsettled order (left at awaiting_deposit)        -> settlement_not_confirmed
 *   2. leg not confirmed by the ledger                    -> settlement_not_confirmed
 *   3. second instruction for an order that has one       -> duplicate_instruction
 *   4. leg amount differs from the order's net USD        -> mismatched_amount
 *   5. leg memo differs from the reference ID             -> mismatched_memo
 * Cases 2, 4 and 5 need a leg the worker would never write. The script alters
 * the leg INSIDE a DB transaction, asks for the instruction, records the
 * refusal and ROLLS THE TRANSACTION BACK, then re-reads the leg to show it is
 * unchanged. Nothing is forged in the stored data.
 *
 * Output: evidence/p2-d1/<runId>/. A run passes at 10/10 + 5/5 + every access check.
 *
 * AGAINST A DEPLOYED BUILD: `--worker`
 *
 *   DATABASE_URL=<the deployment's DB> EVIDENCE_BASE_URL=<its URL> pnpm evidence:p2-d1 --worker
 *
 * The deployment's own worker then does the settling, the instruction
 * creation and the status transactions; this script only drives the HTTP
 * steps and waits for the results in the database. No Stellar key is needed
 * in this process, and nothing here signs a transaction.
 */
import { randomBytes } from 'node:crypto'
import { parseArgs } from 'node:util'
import { and, eq, inArray } from 'drizzle-orm'
import { db } from '@/src/db/client'
import type { Db } from '@/src/db/client'
import { payoutInstructions, payoutStatusChanges, settlements, transferOrders } from '@/src/db/schema'
import { createUser } from '@/src/auth/users'
import { listChangesForInstruction } from '@/src/domain/payout-changes'
import type { PayoutStatus } from '@/src/domain/payout-types'
import { PayoutRejectedError, createPayoutInstruction } from '@/src/domain/payouts'
import type { PayoutInstruction } from '@/src/domain/payouts'
import { getOrder } from '@/src/domain/orders'
import { createAdvisoryLock } from '@/src/worker/lock'
import { consoleLogger } from '@/src/worker/log'
import { PAYOUT_LOCK_KEY, anchorPayoutChanges, livePayoutAnchorPort } from '@/src/worker/payout-anchor'
import { liveStellarPort } from '@/src/worker/ports'
import { settleOnce } from '@/src/worker/settle'
import type { CreateOrderResponse, OperatorPayoutResponse } from '@/app/_lib/types'
import {
  EvidenceRun,
  NO,
  YES,
  amountsEqual,
  assetBalanceOf,
  closePool,
  fromUnits,
  mdTable,
  rebuildIndex,
  shortHash,
  sumAmounts,
  toUnits,
} from './evidence-lib'
import type { Column, RunManifest } from './evidence-lib'

const BASE = (process.env.EVIDENCE_BASE_URL ?? 'http://localhost:3000').replace(/\/+$/, '')
const EXPERT = (h: string) => `https://stellar.expert/explorer/testnet/tx/${h}`

/** Small amounts: the treasury pays the net of each, ~240 USDC in total. */
const CASES: { usd: string; recipient: { fullName: string; bankName: string; accountNumber: string; bankCode?: string }; final: PayoutStatus }[] = [
  { usd: '12.50', recipient: { fullName: 'Maria Santos', bankName: 'BDO Unibank', accountNumber: '00123456789', bankCode: 'BNORPHMM' }, final: 'paid' },
  { usd: '15.00', recipient: { fullName: 'Jose Reyes', bankName: 'BPI', accountNumber: '3189004512' }, final: 'paid' },
  { usd: '18.75', recipient: { fullName: 'Ana Cruz', bankName: 'Metrobank', accountNumber: '0071234567890' }, final: 'paid' },
  { usd: '20.00', recipient: { fullName: 'Mark Bautista', bankName: 'GCash', accountNumber: '09171234567' }, final: 'paid' },
  { usd: '22.40', recipient: { fullName: 'Liza Garcia', bankName: 'Landbank', accountNumber: '1234567890' }, final: 'paid' },
  { usd: '25.00', recipient: { fullName: 'Ramon Dela Cruz', bankName: 'Security Bank', accountNumber: '0000123456789' }, final: 'paid' },
  { usd: '27.50', recipient: { fullName: 'Grace Mendoza', bankName: 'UnionBank', accountNumber: '109876543210' }, final: 'failed' },
  { usd: '30.00', recipient: { fullName: 'Paolo Ramos', bankName: 'Maya', accountNumber: '09981234567' }, final: 'failed' },
  { usd: '33.33', recipient: { fullName: 'Joy Villanueva', bankName: 'RCBC', accountNumber: '7591234560' }, final: 'returned' },
  { usd: '36.00', recipient: { fullName: 'Carlo Aquino', bankName: 'PNB', accountNumber: '107512345678' }, final: 'returned' },
]

// ─── HTTP as the browser does it ───────────────────────────────────────────

interface HttpResult<T> {
  status: number
  body: T
  setCookie: string | null
}

async function http<T>(method: string, path: string, opts: { cookie?: string; body?: unknown } = {}): Promise<HttpResult<T>> {
  const res = await fetch(`${BASE}${path}`, {
    method,
    headers: {
      'content-type': 'application/json',
      ...(opts.cookie ? { cookie: opts.cookie } : {}),
    },
    body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
  })
  const text = await res.text()
  return { status: res.status, body: (text ? JSON.parse(text) : {}) as T, setCookie: res.headers.get('set-cookie') }
}

async function signIn(run: EvidenceRun, role: 'sender' | 'operator'): Promise<string> {
  const email = `${run.id}-${role}@evidence.invalid`
  const password = randomBytes(18).toString('base64url')
  run.registerSecret(password)
  await createUser({ email, password, role })
  const res = await http('POST', '/api/auth/login', { body: { email, password } })
  const m = res.setCookie?.match(/tp_session=([^;]+)/)
  if (res.status !== 200 || !m) throw new Error(`login as ${role} failed: HTTP ${res.status}`)
  run.registerSecret(m[1])
  return `tp_session=${m[1]}`
}

function expectStatus(res: HttpResult<unknown>, want: number, step: string): void {
  if (res.status !== want) throw new Error(`${step}: expected HTTP ${want}, got ${res.status} ${JSON.stringify(res.body)}`)
}

/** Sender chat flow over HTTP. Stops at awaiting_deposit or settlement_ready. */
async function placeOrder(
  run: EvidenceRun,
  cookie: string,
  usd: string,
  recipient: (typeof CASES)[number]['recipient'],
  confirmDeposit: boolean,
): Promise<{ referenceId: string; orderId: string }> {
  const created = await http<CreateOrderResponse>('POST', '/api/orders', { cookie, body: { usdAmount: usd } })
  expectStatus(created, 201, 'create order')
  const token = created.body.accessToken
  run.registerSecret(token)
  const steps: [string, string, unknown?][] = [
    ['confirm-quote', 'POST'],
    ['recipient', 'POST', recipient],
    ['deposit-reference', 'POST'],
  ]
  if (confirmDeposit) steps.push(['confirm-deposit', 'POST'])
  for (const [step, method, body] of steps) {
    expectStatus(await http(method, `/api/orders/${token}/${step}`, { cookie, body }), 200, step)
  }
  const [row] = await db
    .select({ id: transferOrders.id })
    .from(transferOrders)
    .where(eq(transferOrders.referenceId, created.body.order.referenceId))
  return { referenceId: created.body.order.referenceId, orderId: row!.id }
}

// ─── Rolled-back tamper for invalid cases 2, 4, 5 ──────────────────────────

class Rollback extends Error {}

async function refusalInRolledBackTx(
  orderId: string,
  tamper: (tx: Db) => Promise<void>,
): Promise<string> {
  let reason = 'not refused'
  try {
    await db.transaction(async (tx) => {
      // With a live worker the instruction may already exist; remove it inside
      // this transaction (rolled back below) so the guard under test is reached.
      const mine = tx.select({ id: payoutInstructions.id }).from(payoutInstructions).where(eq(payoutInstructions.orderId, orderId))
      await tx.delete(payoutStatusChanges).where(inArray(payoutStatusChanges.instructionId, mine))
      await tx.delete(payoutInstructions).where(eq(payoutInstructions.orderId, orderId))
      await tamper(tx as unknown as Db)
      try {
        await createPayoutInstruction(orderId, tx as unknown as Db)
        reason = 'instruction created (should have been refused)'
      } catch (e) {
        reason = e instanceof PayoutRejectedError ? e.reason : `threw: ${(e as Error).message}`
      }
      throw new Rollback()
    })
  } catch (e) {
    if (!(e instanceof Rollback)) throw e
  }
  return reason
}

async function confirmedLeg(orderId: string) {
  const legs = await db.select().from(settlements).where(eq(settlements.orderId, orderId))
  return legs.find((l) => l.status === 'confirmed') ?? null
}

// ─── Main ──────────────────────────────────────────────────────────────────

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

/** Poll until `done` returns true or the deadline passes. */
async function waitFor(what: string, done: () => Promise<boolean>, timeoutMs: number): Promise<void> {
  const deadline = Date.now() + timeoutMs
  while (!(await done())) {
    if (Date.now() > deadline) {
      throw new Error(`timed out waiting for ${what}. Is the deployment's worker running, with CORRIDOR_PAYOUT_SECRET set?`)
    }
    await sleep(3000)
  }
}

async function main(): Promise<void> {
  const { values } = parseArgs({ options: { worker: { type: 'boolean', default: false } } })
  const useWorker = values.worker === true

  const ping = await fetch(`${BASE}/api/auth/me`).catch(() => null)
  if (!ping) throw new Error(`the web app is not reachable at ${BASE}: start \`pnpm dev\` first`)

  let accounts: { treasury: string | null; payout: string | null; treasuryBalance: string | null } = {
    treasury: null,
    payout: null,
    treasuryBalance: null,
  }
  if (!useWorker) {
    if (!process.env.CORRIDOR_PAYOUT_SECRET?.trim()) {
      throw new Error('CORRIDOR_PAYOUT_SECRET is not set: the payout status transactions cannot be signed. See .env.example.')
    }
    const stellar = await import('@/src/stellar')
    await import('@/src/stellar/payout-status') // fails now, not halfway, if the payout key is wrong

    // A running worker holds these locks and would race this script for the sequences.
    for (const [name, lock] of [
      ['treasury', createAdvisoryLock()],
      ['payout', createAdvisoryLock({ key: PAYOUT_LOCK_KEY })],
    ] as const) {
      const h = await lock.acquire()
      if (!h) throw new Error(`the ${name} lock is held: stop \`pnpm worker\`, or pass --worker to let it do the work`)
      await h.release()
    }

    const needed = sumAmounts(CASES.map((c) => c.usd))
    const balance = await assetBalanceOf(stellar.HORIZON_URL, stellar.TREASURY_PUBLIC, stellar.ASSET_CODE, stellar.ASSET_ISSUER)
    if (toUnits(balance, 7) < toUnits(needed, 7)) {
      throw new Error(`treasury holds ${balance} ${stellar.ASSET_CODE}, this run needs up to ${needed}`)
    }
    accounts = { treasury: stellar.TREASURY_PUBLIC, payout: stellar.PAYOUT_PUBLIC, treasuryBalance: balance }
  }

  const run = new EvidenceRun('p2-d1')
  run.log('p2d1.start', { baseUrl: BASE, mode: useWorker ? 'running worker' : 'in-process', ...accounts })

  const sender = await signIn(run, 'sender')
  const operator = await signIn(run, 'operator')

  // ── Access checks (not counted in the 5 invalid cases, but must all hold).
  const access: { check: string; expected: number; actual: number }[] = []
  const probe = async (check: string, expected: number, res: Promise<HttpResult<unknown>>) =>
    access.push({ check, expected, actual: (await res).status })
  await probe('operator list without a session', 401, http('GET', '/api/operator/payouts'))
  await probe('operator list as a sender', 403, http('GET', '/api/operator/payouts', { cookie: sender }))
  await probe('create order as an operator', 403, http('POST', '/api/orders', { cookie: operator, body: { usdAmount: '10' } }))

  // ── 10 orders through the chat flow, to settlement_ready.
  const orders: { referenceId: string; orderId: string; case: (typeof CASES)[number] }[] = []
  for (const c of CASES) {
    const o = await placeOrder(run, sender, c.usd, c.recipient, true)
    orders.push({ ...o, case: c })
    run.log('p2d1.order_ready', { referenceId: o.referenceId, usd: c.usd })
  }

  // ── Settle them, one at a time, with the worker's own code (or wait for the running worker).
  if (useWorker) {
    await waitFor(
      'the 10 settlements',
      async () => {
        const rows = await Promise.all(orders.map((o) => getOrder(o.orderId)))
        return rows.every((r) => r.status === 'settled' || r.status === 'rejected')
      },
      15 * 60_000,
    )
    const leg = await confirmedLeg(orders[0]!.orderId)
    accounts = { ...accounts, treasury: leg?.sourceAccount ?? null, payout: leg?.destinationAccount ?? null }
    run.log('p2d1.settled_by_worker', accounts)
  } else {
    const lock = createAdvisoryLock()
    for (const o of orders) {
      for (let attempt = 1; attempt <= 4; attempt += 1) {
        const out = await settleOnce(o.orderId, { stellar: liveStellarPort, lock, logger: consoleLogger, actor: `evidence:${run.id}` })
        run.log('p2d1.settle', { referenceId: o.referenceId, kind: out.kind, reason: out.reason, txHash: out.txHash })
        if (out.kind === 'settled' || out.kind === 'failed') break
      }
    }
  }

  // ── Invalid cases 2, 4, 5 on settled orders BEFORE their instruction exists.
  const invalid: { n: number; title: string; referenceId: string; expected: string; actual: string; unchanged: boolean }[] = []
  const tamperCase = async (n: number, title: string, o: (typeof orders)[number], expected: string, tamper: (tx: Db) => Promise<void>) => {
    const before = await confirmedLeg(o.orderId)
    const actual = await refusalInRolledBackTx(o.orderId, tamper)
    const after = await confirmedLeg(o.orderId)
    const unchanged = Boolean(before && after && before.amount === after.amount && before.memo === after.memo && after.status === 'confirmed')
    invalid.push({ n, title, referenceId: o.referenceId, expected, actual, unchanged })
  }
  const o8 = orders[7]!
  const o9 = orders[8]!
  const o10 = orders[9]!
  await tamperCase(2, 'leg not confirmed by the ledger', o8, 'settlement_not_confirmed', async (tx) => {
    await tx.update(settlements).set({ status: 'submitted' }).where(eq(settlements.orderId, o8.orderId))
  })
  await tamperCase(4, 'leg amount differs from net USD (+0.01)', o9, 'mismatched_amount', async (tx) => {
    const leg = (await confirmedLeg(o9.orderId))!
    // 0.01 USDC = 100000 units at 7 decimals.
    await tx.update(settlements).set({ amount: fromUnits(toUnits(leg.amount, 7) + 100000n, 7) }).where(eq(settlements.id, leg.id))
  })
  await tamperCase(5, 'leg memo is another reference ID', o10, 'mismatched_memo', async (tx) => {
    const other = orders[0]!.referenceId
    await tx.update(settlements).set({ memo: other }).where(eq(settlements.orderId, o10.orderId))
  })

  // ── One instruction per settled order (made here, or by the running worker's housekeeping).
  const instructions = new Map<string, PayoutInstruction>()
  if (useWorker) {
    await waitFor(
      'the 10 payout instructions',
      async () => {
        const rows = await db.select().from(payoutInstructions).where(inArray(payoutInstructions.orderId, orders.map((o) => o.orderId)))
        for (const r of rows) instructions.set(r.orderId, r)
        return rows.length === orders.length
      },
      5 * 60_000,
    )
  } else {
    for (const o of orders) {
      try {
        instructions.set(o.orderId, await createPayoutInstruction(o.orderId))
      } catch (e) {
        run.log('p2d1.instruction_refused', { referenceId: o.referenceId, reason: e instanceof PayoutRejectedError ? e.reason : String(e) })
      }
    }
  }

  // ── Invalid case 3: a second instruction for order 1.
  {
    const o1 = orders[0]!
    let actual = 'instruction created (should have been refused)'
    try {
      await createPayoutInstruction(o1.orderId)
    } catch (e) {
      actual = e instanceof PayoutRejectedError ? e.reason : `threw: ${(e as Error).message}`
    }
    invalid.push({ n: 3, title: 'second instruction for the same order', referenceId: o1.referenceId, expected: 'duplicate_instruction', actual, unchanged: true })
  }

  // ── Invalid case 1: an order the sender never paid for.
  {
    const unpaid = await placeOrder(run, sender, '11.00', CASES[0]!.recipient, false)
    let actual = 'instruction created (should have been refused)'
    try {
      await createPayoutInstruction(unpaid.orderId)
    } catch (e) {
      actual = e instanceof PayoutRejectedError ? e.reason : `threw: ${(e as Error).message}`
    }
    invalid.push({ n: 1, title: 'order not settled (awaiting deposit)', referenceId: unpaid.referenceId, expected: 'settlement_not_confirmed', actual, unchanged: true })
  }
  invalid.sort((a, b) => a.n - b.n)

  // ── Lifecycle: dispatched for all, then paid / failed / returned. Each move is one status tx.
  const move = async (to: PayoutStatus, which: typeof orders) => {
    for (const o of which) {
      const ins = instructions.get(o.orderId)
      if (!ins) continue
      const res = await http<OperatorPayoutResponse>('POST', `/api/operator/payouts/${ins.id}/status`, { cookie: operator, body: { to } })
      run.log('p2d1.move_requested', { referenceId: o.referenceId, to, http: res.status })
    }
    if (useWorker) {
      const ids = which.map((o) => instructions.get(o.orderId)?.id).filter((x): x is string => Boolean(x))
      await waitFor(
        `the ${to} status transactions`,
        async () => {
          const open = await db
            .select({ id: payoutStatusChanges.id })
            .from(payoutStatusChanges)
            .where(and(inArray(payoutStatusChanges.instructionId, ids), inArray(payoutStatusChanges.state, ['requested', 'submitted'])))
          return open.length === 0
        },
        10 * 60_000,
      )
      run.log('p2d1.anchored_by_worker', { to })
    } else {
      const outcomes = await anchorPayoutChanges({ port: livePayoutAnchorPort, logger: consoleLogger, limit: 50 })
      for (const out of outcomes) run.log('p2d1.anchor', { ...out })
    }
  }
  await move('dispatched', orders)
  for (const final of ['paid', 'failed', 'returned'] as const) {
    await move(final, orders.filter((o) => o.case.final === final))
  }

  {
    const ins = instructions.get(orders[0]!.orderId)
    if (ins) {
      await probe('operator moves a paid payout back to dispatched', 409, http('POST', `/api/operator/payouts/${ins.id}/status`, { cookie: operator, body: { to: 'dispatched' } }))
      await probe('sender asks for a payout status move', 403, http('POST', `/api/operator/payouts/${ins.id}/status`, { cookie: sender, body: { to: 'paid' } }))
    }
  }

  // ── Results.
  type Row = {
    n: number
    referenceId: string
    usd: string
    settledUsd: string
    php: string
    settlementTx: string
    path: string
    statusTxs: string
    final: string
    pass: boolean
  }
  const rows: Row[] = []
  for (const [i, o] of orders.entries()) {
    const order = await getOrder(o.orderId)
    const leg = await confirmedLeg(o.orderId)
    const ins = instructions.get(o.orderId)
    const changes = ins ? (await listChangesForInstruction(db, ins.id)).reverse() : []
    const confirmed = changes.filter((c) => c.state === 'confirmed')
    for (const c of confirmed) {
      run.writeJson(`tx/${c.txHash}.horizon.json`, c.horizonResponse)
      if (c.signedXdr) run.writeText(`tx/${c.txHash}.xdr`, `${c.signedXdr}\n`)
    }
    const memosOnLedger = confirmed.map((c) => (c.horizonResponse as { memo?: string } | null)?.memo ?? null)
    const pass =
      order.status === 'settled' &&
      Boolean(leg) &&
      Boolean(ins) &&
      amountsEqual(ins?.phpAmount ?? null, order.phpEstimate, 2) &&
      amountsEqual(ins?.settledUsd ?? null, leg?.amount ?? null, 7) &&
      confirmed.length === 2 &&
      changes.length === 2 &&
      confirmed.every((c, k) => memosOnLedger[k] === c.memo) &&
      confirmed[1]?.toStatus === o.case.final
    rows.push({
      n: i + 1,
      referenceId: o.referenceId,
      usd: order.usdAmount,
      settledUsd: leg?.amount ?? '-',
      php: ins?.phpAmount ?? '-',
      settlementTx: leg ? `[${shortHash(leg.txHash)}](${EXPERT(leg.txHash)})` : '-',
      path: ['created', ...confirmed.map((c) => c.toStatus)].join(' > '),
      statusTxs: confirmed.map((c) => `[${c.memo.split(' ')[1]} ${shortHash(c.txHash!)}](${EXPERT(c.txHash!)})`).join('<br>'),
      final: confirmed.at(-1)?.toStatus ?? ins?.status ?? '-',
      pass,
    })
  }

  const orderCols: Column<Row>[] = [
    { header: '#', get: (r) => r.n },
    { header: 'Reference ID', get: (r) => r.referenceId },
    { header: 'USD sent', get: (r) => r.usd },
    { header: 'USDC settled', get: (r) => r.settledUsd },
    { header: 'PHP payout', get: (r) => r.php },
    { header: 'Settlement tx', get: (r) => r.settlementTx },
    { header: 'Payout path', get: (r) => r.path },
    { header: 'Status txs (memo code)', get: (r) => r.statusTxs },
    { header: 'Result', get: (r) => (r.pass ? YES : NO) },
  ]
  type Inv = (typeof invalid)[number]
  const invCols: Column<Inv>[] = [
    { header: '#', get: (r) => r.n },
    { header: 'Invalid case', get: (r) => r.title },
    { header: 'Reference ID', get: (r) => r.referenceId },
    { header: 'Expected refusal', get: (r) => r.expected },
    { header: 'Actual', get: (r) => r.actual },
    { header: 'Stored leg unchanged', get: (r) => (r.unchanged ? 'yes' : 'NO') },
    { header: 'Result', get: (r) => (r.actual === r.expected && r.unchanged ? YES : NO) },
  ]
  type Acc = (typeof access)[number]
  const accCols: Column<Acc>[] = [
    { header: 'Access check', get: (r) => r.check },
    { header: 'Expected HTTP', get: (r) => r.expected },
    { header: 'Actual HTTP', get: (r) => r.actual },
    { header: 'Result', get: (r) => (r.actual === r.expected ? YES : NO) },
  ]

  const okOrders = rows.filter((r) => r.pass).length
  const okInvalid = invalid.filter((r) => r.actual === r.expected && r.unchanged).length
  const okAccess = access.filter((r) => r.actual === r.expected).length
  const headline = `${okOrders}/10 instructions · ${okInvalid}/5 invalid refused · ${okAccess}/${access.length} access checks`
  const pass = okOrders === 10 && okInvalid === 5 && okAccess === access.length

  run.writeCsv('p2-d1-orders.csv', orderCols, rows)
  run.writeCsv('p2-d1-invalid.csv', invCols, invalid)
  run.writeText(
    'p2-d1-results.md',
    [
      '# Phase 2 D1 - simulated PHP payout instructions',
      '',
      `Run \`${run.id}\` against ${BASE}. Stellar testnet. The PHP payout is simulated: no bank is contacted.`,
      '',
      `**${headline}** - overall ${pass ? YES : NO}`,
      '',
      '## 10 settled orders, one instruction each',
      '',
      'Each order went through the chat flow over HTTP as a signed-in sender, was settled on the ledger by the worker code, and got exactly one payout instruction. An operator then moved each instruction through the lifecycle over HTTP; every move is a testnet transaction from the payout account with the memo `<reference ID> <code>` (DISP, PAID, FAIL, RTND). A row passes when the instruction matches the order and the settlement, and both status transactions are confirmed with the expected memo.',
      '',
      mdTable(orderCols, rows),
      '',
      '## 5 invalid cases, all refused',
      '',
      'Cases 2, 4 and 5 change the settlement leg inside a database transaction, ask for an instruction, record the refusal, and roll the transaction back. "Stored leg unchanged" re-reads the leg afterwards.',
      '',
      mdTable(invCols, invalid),
      '',
      '## Access control',
      '',
      mdTable(accCols, access),
      '',
      'Raw Horizon JSON and signed XDR of every status transaction are in `tx/`.',
      '',
    ].join('\n'),
  )

  const manifest: RunManifest = {
    deliverable: 'p2-d1',
    runId: run.id,
    startedAt: run.startedAt.toISOString(),
    finishedAt: new Date().toISOString(),
    headline,
    pass,
    baseUrl: BASE,
    mode: useWorker ? 'running worker' : 'in-process',
    treasury: accounts.treasury,
    payoutAccount: accounts.payout,
    orders: rows.map((r) => ({ referenceId: r.referenceId, pass: r.pass, final: r.final })),
    invalid,
    access,
    files: run.files(),
  }
  run.writeJson('run.json', manifest)
  rebuildIndex()
  run.log('p2d1.done', { headline, pass, dir: run.rel(run.dir) })
  if (!pass) process.exitCode = 1
}

main()
  .catch((err: unknown) => {
    console.error(err instanceof Error ? err.message : err)
    process.exitCode = 1
  })
  .finally(() => closePool(db))
