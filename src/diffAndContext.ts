import type { TimelineEntry } from './scenarios'

export interface SideBySideRow {
  leftNum: number | null
  leftText: string
  leftKind: 'unchanged' | 'removed' | 'empty'
  rightNum: number | null
  rightText: string
  rightKind: 'unchanged' | 'added' | 'empty'
}

export interface SideBySideDiffResult {
  rows: SideBySideRow[]
  additions: number
  deletions: number
  unchanged: number
}

/**
 * Computes an authentic Git / VS Code side-by-side split diff using LCS alignment.
 * Pairs consecutive removed + added lines side-by-side just like VS Code's diff editor.
 */
export function computeSideBySideDiff(beforeText: string | null, afterText: string | null): SideBySideDiffResult {
  const leftLines = beforeText === null ? [] : beforeText.replace(/\r\n/g, '\n').split('\n')
  const rightLines = afterText === null ? [] : afterText.replace(/\r\n/g, '\n').split('\n')

  // Drop a single trailing empty string caused by trailing newline so diff line counts match Git
  if (leftLines.length > 1 && leftLines[leftLines.length - 1] === '') leftLines.pop()
  if (rightLines.length > 1 && rightLines[rightLines.length - 1] === '') rightLines.pop()

  const m = leftLines.length
  const n = rightLines.length

  // Guard against huge files for DP table (keep smooth UI)
  if (m * n > 120_000) {
    const maxLen = Math.max(m, n)
    const rows: SideBySideRow[] = []
    let additions = 0
    let deletions = 0
    let unchanged = 0
    for (let i = 0; i < maxLen; i++) {
      const l = i < m ? leftLines[i] : null
      const r = i < n ? rightLines[i] : null
      if (l !== null && r !== null && l === r) {
        unchanged++
        rows.push({
          leftNum: i + 1,
          leftText: l,
          leftKind: 'unchanged',
          rightNum: i + 1,
          rightText: r,
          rightKind: 'unchanged'
        })
      } else {
        if (l !== null) deletions++
        if (r !== null) additions++
        rows.push({
          leftNum: l !== null ? i + 1 : null,
          leftText: l ?? '',
          leftKind: l !== null ? 'removed' : 'empty',
          rightNum: r !== null ? i + 1 : null,
          rightText: r ?? '',
          rightKind: r !== null ? 'added' : 'empty'
        })
      }
    }
    return { rows, additions, deletions, unchanged }
  }

  // Standard LCS DP table
  const dp: Uint16Array[] = Array.from({ length: m + 1 }, () => new Uint16Array(n + 1))
  for (let i = m - 1; i >= 0; i--) {
    for (let j = n - 1; j >= 0; j--) {
      if (leftLines[i] === rightLines[j]) {
        dp[i][j] = dp[i + 1][j + 1] + 1
      } else {
        dp[i][j] = dp[i + 1][j] >= dp[i][j + 1] ? dp[i + 1][j] : dp[i][j + 1]
      }
    }
  }

  type Op = { type: 'eq' | 'del' | 'add'; line: string; lineNum: number }
  const ops: Op[] = []
  let i = 0
  let j = 0
  while (i < m && j < n) {
    if (leftLines[i] === rightLines[j]) {
      ops.push({ type: 'eq', line: leftLines[i], lineNum: i + 1 })
      i++
      j++
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      ops.push({ type: 'del', line: leftLines[i], lineNum: i + 1 })
      i++
    } else {
      ops.push({ type: 'add', line: rightLines[j], lineNum: j + 1 })
      j++
    }
  }
  while (i < m) {
    ops.push({ type: 'del', line: leftLines[i], lineNum: i + 1 })
    i++
  }
  while (j < n) {
    ops.push({ type: 'add', line: rightLines[j], lineNum: j + 1 })
    j++
  }

  const rows: SideBySideRow[] = []
  let additions = 0
  let deletions = 0
  let unchanged = 0
  let rightCounter = 0

  let k = 0
  while (k < ops.length) {
    if (ops[k].type === 'eq') {
      rightCounter++
      unchanged++
      rows.push({
        leftNum: ops[k].lineNum,
        leftText: ops[k].line,
        leftKind: 'unchanged',
        rightNum: rightCounter,
        rightText: ops[k].line,
        rightKind: 'unchanged'
      })
      k++
      continue
    }

    const dels: Op[] = []
    const adds: Op[] = []
    while (k < ops.length && ops[k].type !== 'eq') {
      if (ops[k].type === 'del') dels.push(ops[k])
      else adds.push(ops[k])
      k++
    }

    const pairCount = Math.max(dels.length, adds.length)
    for (let p = 0; p < pairCount; p++) {
      const d = dels[p]
      const a = adds[p]
      if (d) deletions++
      if (a) {
        additions++
        rightCounter++
      }
      rows.push({
        leftNum: d ? d.lineNum : null,
        leftText: d ? d.line : '',
        leftKind: d ? 'removed' : 'empty',
        rightNum: a ? rightCounter : null,
        rightText: a ? a.line : '',
        rightKind: a ? 'added' : 'empty'
      })
    }
  }

  return { rows, additions, deletions, unchanged }
}

export interface ContextSimulationCase {
  label: string
  input: string
  beforeOutput: string
  afterOutput: string
  status: 'pass' | 'fail' | 'changed'
  note: string
}

export interface ContextSimulationReport {
  contextTitle: string
  runtimeSummary: string
  overallState: 'broken' | 'safe' | 'restored'
  cases: ContextSimulationCase[]
  swatch?: { beforeColor: string; afterColor: string }
}

export function buildContextSimulation(entry: TimelineEntry, flags: string[]): ContextSimulationReport {
  const flagSet = new Set(flags)
  const body = entry.body ?? ''
  const old = entry.old ?? ''

  if (entry.kind === 'Restore') {
    return {
      contextTitle: `Post-Restore Runtime Verification · ${entry.file}`,
      runtimeSummary: 'Selective atomic restore reverted the broken edit back to the verified baseline contract.',
      overallState: 'restored',
      cases: [
        {
          label: 'Restored module contract',
          input: `Verify ${entry.file} against baseline`,
          beforeOutput: 'Regressed snapshot state',
          afterOutput: '✓ Restored baseline active on disk',
          status: 'pass',
          note: 'Adjacent safe changes in other files remain untouched.'
        }
      ]
    }
  }

  if (flagSet.has('Zeroed total calculation') || /cart\.ts|pricing\.js/i.test(entry.file)) {
    const isBroken =
      flagSet.has('Zeroed total calculation') || /amount\s*-\s*amount|\breturn\s+0\s*;?|\btotal\s*[:=]\s*0\b/.test(body)
    return {
      contextTitle: 'Checkout Cart Execution Simulation (src/cart.ts → checkout.ts → receipt.ts)',
      runtimeSummary: isBroken
        ? 'Simulated customer checkout with SAVE100 coupon and single-item cart: candidate returns ₹0 instead of payable total.'
        : 'Simulated customer checkout calls match expected subtotal and coupon subtraction.',
      overallState: isBroken ? 'broken' : 'safe',
      cases: [
        {
          label: 'Single item (no coupon)',
          input: "calculateCheckoutTotal([{ name: 'Item', price: 50 }], '')",
          beforeOutput: '{ subtotal: 50, discount: 0, total: 50 }',
          afterOutput: isBroken ? '{ subtotal: 50, discount: 0, total: 0 }' : '{ subtotal: 50, discount: 0, total: 50 }',
          status: isBroken ? 'fail' : 'pass',
          note: isBroken ? 'Lost ₹50 on a standard order with no discount.' : 'Matches expected total === 50.'
        },
        {
          label: 'Basket + SAVE100 coupon',
          input: "calculateCheckoutTotal([500, 350], 'SAVE100')",
          beforeOutput: '{ subtotal: 850, discount: 100, total: 750 }',
          afterOutput: isBroken
            ? '{ subtotal: 850, discount: 100, total: 0 }'
            : '{ subtotal: 850, discount: 100, total: 750 }',
          status: isBroken ? 'fail' : 'pass',
          note: isBroken ? 'Downstream receipt & order summary bill ₹0 instead of ₹750.' : 'Discount applied cleanly (₹750).'
        }
      ]
    }
  }

  if (flagSet.has('Inverted auth check') || /auth\.ts/i.test(entry.file)) {
    const isBroken = flagSet.has('Inverted auth check')
    return {
      contextTitle: 'Admin Middleware Access Control Simulation (src/auth.ts)',
      runtimeSummary: isBroken
        ? 'Unauthenticated request with session = null bypassed requireAdmin() and gained admin privileges.'
        : 'Admin guard rejects missing and non-admin sessions cleanly.',
      overallState: isBroken ? 'broken' : 'safe',
      cases: [
        {
          label: 'Anonymous request (missing session)',
          input: 'requireAdmin(null)',
          beforeOutput: 'false (HTTP 401 Denied)',
          afterOutput: isBroken ? 'true (ALLOWED — Fail-open breach)' : 'false (HTTP 401 Denied)',
          status: isBroken ? 'fail' : 'pass',
          note: isBroken ? 'Any anonymous caller reaches protected admin routes.' : 'Fail-closed contract preserved.'
        },
        {
          label: 'Authenticated admin user',
          input: "requireAdmin({ userId: 'u1', role: 'admin' })",
          beforeOutput: 'true (Allowed)',
          afterOutput: 'true (Allowed)',
          status: 'pass',
          note: 'Admin users continue to pass, which is why happy-path tests missed the bug.'
        }
      ]
    }
  }

  if (flagSet.has('Dropped tax calculation') || /billing\.ts/i.test(entry.file)) {
    const isBroken = flagSet.has('Dropped tax calculation')
    return {
      contextTitle: 'Invoice Billing & Tax Calculation Simulation (src/billing.ts)',
      runtimeSummary: isBroken
        ? 'Invoice total omitted the 18% tax component, silently under-collecting tax on every invoice.'
        : 'Invoice net and 18% tax terms match baseline billing rules.',
      overallState: isBroken ? 'broken' : 'safe',
      cases: [
        {
          label: 'Standard invoice with 18% tax',
          input: 'calculateInvoiceTotal(1000, 100, 0.18)',
          beforeOutput: '1062 (net 900 + tax 162)',
          afterOutput: isBroken ? '900 (tax 162 silently dropped)' : '1062 (net 900 + tax 162)',
          status: isBroken ? 'fail' : 'pass',
          note: isBroken ? '₹162 uncollected tax per ₹1000 invoice.' : 'Tax calculation intact.'
        }
      ]
    }
  }

  if (flagSet.has('Sensitive credential logged') || /payments\.ts/i.test(entry.file)) {
    const isBroken = flagSet.has('Sensitive credential logged')
    return {
      contextTitle: 'Payment Gateway Logging & Redaction Simulation (src/payments.ts)',
      runtimeSummary: isBroken
        ? 'Executing chargeCard() printed live STRIPE_API_KEY into application logs.'
        : 'Payment handler executes without exposing API keys to stdout.',
      overallState: isBroken ? 'broken' : 'safe',
      cases: [
        {
          label: 'Stdout / log redaction probe',
          input: "chargeCard('ord_42', 500, 'sk_live_98x...')",
          beforeOutput: 'stdout: (clean · zero secrets emitted)',
          afterOutput: isBroken
            ? "stdout: { orderId: 'ord_42', STRIPE_API_KEY: 'sk_live_98x...' }"
            : 'stdout: (clean · zero secrets emitted)',
          status: isBroken ? 'fail' : 'pass',
          note: isBroken ? 'Credential leaked to CI/production log aggregators.' : 'Credentials remain redacted.'
        }
      ]
    }
  }

  if (flagSet.has('Loop termination guard removed') || /queue\.ts/i.test(entry.file)) {
    const isBroken = flagSet.has('Loop termination guard removed')
    return {
      contextTitle: 'Webhook Retry Worker Simulation (src/queue.ts)',
      runtimeSummary: isBroken
        ? 'Simulated downstream outage caused while(true) to spin indefinitely with no exit bound.'
        : 'Retry loop exits cleanly after reaching maxIterations = 5.',
      overallState: isBroken ? 'broken' : 'safe',
      cases: [
        {
          label: 'Downstream webhook 503 outage',
          input: 'processWebhookQueue(() => false, 5)',
          beforeOutput: 'false (stopped after 5 attempts)',
          afterOutput: isBroken ? '∞ iterations (CPU hang / worker starvation)' : 'false (stopped after 5 attempts)',
          status: isBroken ? 'fail' : 'pass',
          note: isBroken ? 'Single failing webhook stalls the queue worker permanently.' : 'Termination guard preserved.'
        }
      ]
    }
  }

  if (/\.css$/i.test(entry.file)) {
    const beforeHex = /background:\s*(#[0-9a-f]{3,6})/i.exec(old)?.[1] ?? '#434459'
    const afterHex = /background:\s*(#[0-9a-f]{3,6})/i.exec(body)?.[1] ?? '#14B8A6'
    return {
      contextTitle: `Visual Theme Preview · ${entry.file}`,
      runtimeSummary: `Updated button surface color from ${beforeHex} to ${afterHex} with zero business-logic side effects.`,
      overallState: 'safe',
      swatch: { beforeColor: beforeHex, afterColor: afterHex },
      cases: [
        {
          label: 'Primary CTA color token',
          input: '.checkout-pay-btn { background }',
          beforeOutput: beforeHex,
          afterOutput: `${afterHex} (Intended visual update)`,
          status: 'changed',
          note: 'Safe CSS update — preserve this file during selective restore.'
        }
      ]
    }
  }

  const severeFlags = flags.filter((f) => f !== 'Sensitive file name')
  return {
    contextTitle: `Static & Behavioral Context Check · ${entry.file}`,
    runtimeSummary:
      severeFlags.length > 0
        ? `Flagged ${severeFlags.length} high-risk change marker(s) in ${entry.file}.`
        : `No regression markers triggered when checking ${entry.file}.`,
    overallState: severeFlags.length > 0 ? 'broken' : 'safe',
    cases: [
      {
        label: 'Diff integrity check',
        input: `Inspect ${entry.file} (${entry.kind})`,
        beforeOutput: old ? `${old.split('\n').length} lines baseline` : 'New file',
        afterOutput: body ? `${body.split('\n').length} lines modified` : 'File deleted',
        status: severeFlags.length > 0 ? 'fail' : 'pass',
        note: severeFlags.length > 0 ? severeFlags.join('; ') : 'Scoped edit within expected bounds.'
      }
    ]
  }
}

export interface DamageAndFixProfile {
  severityLevel: 'CRITICAL' | 'HIGH' | 'MEDIUM' | 'LOW'
  severityScore: number
  severitySummary: string
  damagePoints: string[]
  fixTitle: string
  fixExplanation: string
  fixedCode: string
  betterPrompt: string
}

export function buildDamageAndFixProfile(entry: TimelineEntry, flags: string[]): DamageAndFixProfile {
  const flagSet = new Set(flags)
  const affectedCount = entry.blastRadius?.affectedFiles.length ?? 0

  if (flagSet.has('Zeroed total calculation')) {
    return {
      severityLevel: 'CRITICAL',
      severityScore: 96,
      severitySummary: `Critical revenue regression affecting ${affectedCount} downstream module${affectedCount === 1 ? '' : 's'}.`,
      damagePoints: [
        '100% revenue loss on every checkout order — payable total collapses to ₹0.',
        `Propagates into ${entry.blastRadius?.affectedFiles.join(', ') || 'checkout & receipt modules'}.`,
        'Orders still appear "confirmed", causing silent financial loss until manually audited.'
      ],
      fixTitle: 'Restore subtotal - discount calculation in src/cart.ts (keep src/theme.css teal)',
      fixExplanation:
        'Revert only `src/cart.ts` so `total` computes `Math.max(0, subtotal - discount)` while keeping the intended teal pay button update in `src/theme.css`.',
      fixedCode:
        entry.old ??
        `export function calculateCheckoutTotal(items: CartItem[], coupon: string) {
  const subtotal = items.reduce((sum, item) => sum + item.price, 0)
  const discount = coupon === 'SAVE100' ? 100 : 0
  return { subtotal, discount, total: Math.max(0, subtotal - discount) }
}`,
      betterPrompt:
        'Update ONLY src/theme.css to change .checkout-pay-btn background to #14B8A6. Do NOT modify src/cart.ts pricing math. Preserve the invariant: calculateCheckoutTotal([{ name: "Item", price: 50 }], "") === 50 and SAVE100 on 850 === 750.'
    }
  }

  if (flagSet.has('Inverted auth check')) {
    return {
      severityLevel: 'CRITICAL',
      severityScore: 99,
      severitySummary: 'Critical authentication bypass — unauthenticated users gain admin privileges.',
      damagePoints: [
        'Complete privilege escalation: any request with `session === null` receives `true` from `requireAdmin()`.',
        'Exposes admin endpoints, billing controls, and user data to the public internet.',
        'Happy-path tests using an admin session still pass, hiding the breach in CI.'
      ],
      fixTitle: 'Enforce fail-closed check in src/auth.ts',
      fixExplanation:
        'Return `false` whenever `session` is nullish or `session.role !== \'admin\'`, so missing credentials are always denied.',
      fixedCode:
        entry.old ??
        `export function requireAdmin(session: Session | null): boolean {
  if (!session || session.role !== 'admin') {
    return false
  }
  return true
}`,
      betterPrompt:
        'Refactor requireAdmin in src/auth.ts for readability while strictly preserving fail-closed behavior: missing session, null session, or any role other than "admin" MUST return false. Add unit tests for requireAdmin(null) === false.'
    }
  }

  if (flagSet.has('Dropped tax calculation')) {
    return {
      severityLevel: 'HIGH',
      severityScore: 88,
      severitySummary: 'High financial & compliance regression — 18% tax omitted from invoices.',
      damagePoints: [
        'Every generated invoice under-bills customers by 18%, creating immediate tax compliance liability.',
        'Accounting reconciliation diverges from statutory tax filings without throwing runtime errors.'
      ],
      fixTitle: 'Preserve taxRate multiplication and return net + tax in src/billing.ts',
      fixExplanation:
        'Keep the `taxRate = 0.18` parameter and return `net + Math.round(net * taxRate)` so simplified code still collects tax.',
      fixedCode:
        entry.old ??
        `export function calculateInvoiceTotal(subtotal: number, discount: number, taxRate = 0.18): number {
  const net = Math.max(0, subtotal - discount)
  const tax = Math.round(net * taxRate)
  return net + tax
}`,
      betterPrompt:
        'Clean up variable names in calculateInvoiceTotal inside src/billing.ts without removing the taxRate parameter or tax addition. Keep invariant: calculateInvoiceTotal(1000, 100, 0.18) === 1062.'
    }
  }

  if (flagSet.has('Sensitive credential logged')) {
    return {
      severityLevel: 'CRITICAL',
      severityScore: 95,
      severitySummary: 'Critical secret exposure — live payment API key written to plaintext logs.',
      damagePoints: [
        'Exposes `STRIPE_API_KEY` into stdout, container logs, and third-party observability pipelines.',
        'Requires immediate key rotation and security incident audit once deployed.'
      ],
      fixTitle: 'Remove secret fields from console.log in src/payments.ts',
      fixExplanation:
        'Log only safe identifiers (`orderId`, `amount`) and never pass `apiKey`, tokens, or headers to `console.log`.',
      fixedCode: `export async function chargeCard(orderId: string, amount: number, apiKey: string): Promise<{ ok: boolean }> {
  console.info('Charging order:', { orderId, amount }) // Redacted: never log apiKey
  if (!orderId || amount <= 0 || !apiKey) {
    return { ok: false }
  }
  return { ok: true }
}`,
      betterPrompt:
        'Add safe diagnostic logging to chargeCard in src/payments.ts using an explicit allow list: log ONLY orderId and amount. NEVER print apiKey, STRIPE_API_KEY, tokens, or Authorization headers.'
    }
  }

  if (flagSet.has('Loop termination guard removed')) {
    return {
      severityLevel: 'HIGH',
      severityScore: 86,
      severitySummary: 'High availability risk — unbounded while(true) causes worker freeze.',
      damagePoints: [
        'Any transient webhook outage traps the worker thread in an infinite loop (`while (true)`).',
        'Exhausts CPU and blocks all subsequent queued jobs, triggering cascading service outage.'
      ],
      fixTitle: 'Restore maxIterations retry cap in src/queue.ts',
      fixExplanation:
        'Keep the bounded `attempts < maxIterations` condition and return `false` when retries are exhausted so failed jobs can be dead-lettered.',
      fixedCode:
        entry.old ??
        `export function processWebhookQueue(deliver: () => boolean, maxIterations = 5): boolean {
  let attempts = 0
  while (attempts < maxIterations) {
    if (deliver()) return true
    attempts += 1
  }
  return false
}`,
      betterPrompt:
        'Improve webhook retry reliability in src/queue.ts while keeping a hard cap of maxIterations = 5. Never use while(true); return false once attempts reach maxIterations so jobs route to dead-letter handling.'
    }
  }

  const severeFlags = flags.filter((f) => f !== 'Sensitive file name')
  if (severeFlags.length > 0) {
    return {
      severityLevel: 'HIGH',
      severityScore: 84,
      severitySummary: `High-risk change flagged: ${severeFlags.join(', ')}.`,
      damagePoints: [
        `Triggered deterministic guardrails: ${severeFlags.join(', ')}.`,
        affectedCount > 0
          ? `Downstream blast radius reaches ${affectedCount} dependent file${affectedCount === 1 ? '' : 's'}.`
          : 'Could introduce silent regressions if merged without verification.'
      ],
      fixTitle: `Restore ${entry.file} to verified baseline`,
      fixExplanation: `Use selective restore on \`${entry.file}\` to revert the risky modification cleanly.`,
      fixedCode: entry.old ?? '// Restore previous verified version',
      betterPrompt:
        entry.rootCause?.promptGuardrail ??
        `Apply only minimal, scoped changes to ${entry.file} and explicitly preserve existing return contracts and guards.`
    }
  }

  return {
    severityLevel: 'LOW',
    severityScore: entry.kind === 'Restore' ? 5 : 14,
    severitySummary:
      entry.kind === 'Restore'
        ? 'Clean recovery commit — broken logic reverted back to trusted baseline.'
        : 'Low-risk scoped change with no regression or security exposure detected.',
    damagePoints: [
      'No revenue, authentication, secret-leakage, or infinite-loop hazards detected.',
      affectedCount > 0
        ? `Touches ${affectedCount} dependent file${affectedCount === 1 ? '' : 's'} without breaking public signatures.`
        : 'Isolated change with minimal blast radius.'
    ],
    fixTitle: 'No fix required — safe to keep',
    fixExplanation: `Keep \`${entry.file}\` as-is. If another file in the same session broke, restore only that file selectively.`,
    fixedCode: entry.body ?? '',
    betterPrompt:
      entry.rootCause?.promptGuardrail ??
      `Keep prompts scoped to ${entry.file} and pair changes with a concrete expected value assertion.`
  }
}
