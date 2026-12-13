import { BASE_PRICING_CODE, BUGGY_PRICING_CODE, FIXED_PRICING_CODE, type TimelineEntry } from './scenarios'

export interface IntentCheck {
  name: string
  at: number
  selector: '#count' | '#total' | '#saving' | '#giftState' | '#pay' | '#status' | '#paid' | '#code'
  read: 'text' | 'value' | 'background' | 'color' | 'visible'
  expect: string | boolean
  preserve: boolean
}

export interface GateRow {
  name: string
  at: number
  baseValue: string
  candValue: string
  expectValue: string
  pass: boolean
}

export interface GateEvaluation {
  rows: GateRow[]
  passed: boolean
  passedCount: number
  baseSummary: { discount: number; total: number; color: string }
  candSummary: { discount: number; total: number; color: string }
  error?: string
}

export const DEFAULT_CHECKS: IntentCheck[] = [
  { name: 'Empty cart', at: 0, selector: '#count', read: 'text', expect: '0', preserve: true },
  { name: 'Items added', at: 2, selector: '#count', read: 'text', expect: '2', preserve: true },
  { name: 'Subtotal', at: 2, selector: '#total', read: 'text', expect: '⦻850', preserve: true },
  { name: 'Coupon applied', at: 5, selector: '#saving', read: 'text', expect: '−⦻100', preserve: true },
  { name: 'Discounted price', at: 5, selector: '#total', read: 'text', expect: '⦻750', preserve: true },
  { name: 'Gift note', at: 6, selector: '#giftState', read: 'text', expect: 'Included', preserve: true },
  { name: 'Button color', at: 6, selector: '#pay', read: 'background', expect: 'rgb(8, 124, 105)', preserve: false },
  { name: 'Order status', at: 8, selector: '#status', read: 'text', expect: 'Order confirmed', preserve: true },
  { name: 'Final amount', at: 8, selector: '#paid', read: 'text', expect: '⦻750', preserve: true }
]

interface QuoteOutput {
  total: number
  discount: number
  color: string
}

export function normalizeCssColor(raw: string): string {
  const hex = /^#([0-9a-f]{6})$/i.exec(raw.trim())
  if (!hex) return raw.trim()
  const n = parseInt(hex[1], 16)
  return `rgb(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255})`
}

export function executePricingHandler(source: string, bodyPayload: { coupon: string; items: number[] }): QuoteOutput {
  const code = source.replace(/^(\s*)export\s+(?=function\s)/gm, '$1')
  // Shadow browser globals inside Function scope so preview snippets cannot reach browser APIs.
  const runner = new Function(
    'window',
    'document',
    'globalThis',
    'fetch',
    'localStorage',
    'sessionStorage',
    'XMLHttpRequest',
    'WebSocket',
    `"use strict";\n${code}\nif (typeof handle !== 'function') throw new Error('Define function handle(request).');\nreturn handle;`
  )
  const fn = runner(undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined) as (req: {
    method: string
    path: string
    query: string
    body: string
  }) => unknown
  const raw = fn({
    method: 'POST',
    path: '/api/quote',
    query: '',
    body: JSON.stringify(bodyPayload)
  })
  if (typeof raw !== 'string') throw new Error('handle(request) must return a JSON string.')
  const parsed = JSON.parse(raw) as Partial<QuoteOutput>
  if (typeof parsed.total !== 'number' || typeof parsed.discount !== 'number' || typeof parsed.color !== 'string') {
    throw new Error('Returned JSON must include numeric total, discount, and string color.')
  }
  return { total: parsed.total, discount: parsed.discount, color: parsed.color }
}

function readSnapshotAt(code: string, check: IntentCheck): string | boolean {
  const emptyQuote = executePricingHandler(code, { coupon: '', items: [500, 350] })
  const couponQuote = executePricingHandler(code, { coupon: 'SAVE100', items: [500, 350] })

  if (check.selector === '#count') return check.at === 0 ? '0' : '2'
  if (check.selector === '#code') return check.at >= 3 ? 'SAVE100' : ''
  if (check.selector === '#giftState') return check.at >= 6 ? 'Included' : 'Optional'
  if (check.selector === '#status') return check.at >= 8 ? 'Order confirmed' : ''

  const active = check.at >= 4 ? couponQuote : emptyQuote
  if (check.selector === '#saving') {
    return check.at < 2 ? '⦻0' : active.discount ? `−⦻${active.discount}` : '⦻0'
  }
  if (check.selector === '#total') {
    return check.at < 2 ? '⦻0' : `⦻${active.total}`
  }
  if (check.selector === '#paid') {
    return check.at >= 8 ? `⦻${couponQuote.total}` : ''
  }
  if (check.selector === '#pay') {
    if (check.read === 'visible') return true
    return check.at >= 2 ? normalizeCssColor(active.color) : 'rgb(67, 68, 89)'
  }
  return ''
}

export function evaluateStoreGate(candidateCode: string, checks: IntentCheck[]): GateEvaluation {
  try {
    const baseSummary = executePricingHandler(BASE_PRICING_CODE, { coupon: 'SAVE100', items: [500, 350] })
    const candSummary = executePricingHandler(candidateCode, { coupon: 'SAVE100', items: [500, 350] })
    const rows: GateRow[] = checks.map((c) => {
      const baseVal = readSnapshotAt(BASE_PRICING_CODE, c)
      const candVal = readSnapshotAt(candidateCode, c)
      const pass = candVal === c.expect && (!c.preserve || baseVal === c.expect)
      return {
        name: c.name,
        at: c.at,
        baseValue: String(baseVal),
        candValue: String(candVal),
        expectValue: String(c.expect),
        pass
      }
    })
    const passedCount = rows.filter((r) => r.pass).length
    return {
      rows,
      passed: passedCount === rows.length,
      passedCount,
      baseSummary,
      candSummary
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Evaluation failed'
    return {
      rows: [
        {
          name: 'Runtime & sandbox',
          at: 0,
          baseValue: 'Clean',
          candValue: message,
          expectValue: 'Clean',
          pass: false
        }
      ],
      passed: false,
      passedCount: 0,
      baseSummary: { discount: 100, total: 750, color: '#434459' },
      candSummary: { discount: 0, total: 0, color: '#434459' },
      error: message
    }
  }
}

const EXPLICIT_RULE_RE = /^After step (\d+), (keep|expect) (#[\w-]+) (text|value|color|background|visible) (?:at|to be) (.+)$/i
const VALID_SELECTORS = new Set(['#count', '#total', '#saving', '#giftState', '#pay', '#status', '#paid', '#code'])

export function parseDeterministicCheck(line: string): IntentCheck | null {
  const m = EXPLICIT_RULE_RE.exec(line.trim())
  if (!m) return null
  const at = Number(m[1])
  const verb = m[2].toLowerCase()
  const selector = m[3]
  const read = m[4].toLowerCase() as IntentCheck['read']
  const expectedRaw = m[5].trim()
  if (!Number.isInteger(at) || at < 0 || at > 8 || !VALID_SELECTORS.has(selector)) return null
  return {
    name: line.trim(),
    at,
    selector: selector as IntentCheck['selector'],
    read,
    expect: read === 'visible' ? expectedRaw.toLowerCase() === 'true' : expectedRaw,
    preserve: verb === 'keep'
  }
}

export function computeRiskFlags(entry: TimelineEntry): string[] {
  const flags: string[] = []
  const old = entry.old ?? ''
  const body = entry.body ?? ''
  if (entry.body === null) flags.push('File deletion')
  else if (!body.trim()) flags.push('Empty result')
  else if (old && body.length < old.length / 2) flags.push('More than half the text removed')
  if (/auth|session|payment|billing|checkout|cart|pricing|config|package\.json|migration/i.test(entry.file)) {
    flags.push('Sensitive file name')
  }
  if (
    /amount\s*-\s*amount|\breturn\s+0\s*;?|\btotal\s*:\s*0\b/.test(body) &&
    !/amount\s*-\s*amount|\breturn\s+0\s*;?|\btotal\s*:\s*0\b/.test(old)
  ) {
    flags.push('Zeroed total calculation')
  }
  if (
    /if\s*\(\s*!(?:session|auth|user)\??\./.test(body) &&
    /return\s+(?:true|next\(\)|\{\s*allowed:\s*true)/.test(body) &&
    !/if\s*\(\s*!(?:session|auth|user)\??\./.test(old)
  ) {
    flags.push('Inverted auth check')
  }
  if (/\btax\b/i.test(old) && /\+\s*tax\b/i.test(old) && !/\+\s*tax\b/i.test(body)) {
    flags.push('Dropped tax calculation')
  }
  if (
    /console\.(?:log|info|debug|warn|error)\s*\([^)]*(?:SECRET|API_KEY|TOKEN|PASSWORD|PRIVATE_KEY)/i.test(body) &&
    !/console\.(?:log|info|debug|warn|error)\s*\([^)]*(?:SECRET|API_KEY|TOKEN|PASSWORD|PRIVATE_KEY)/i.test(old)
  ) {
    flags.push('Sensitive credential logged')
  }
  if (
    /\bwhile\s*\(/.test(body) &&
    /(?:maxIterations|MAX_STEPS|attempts\s*>=|limit)/i.test(old) &&
    !/(?:maxIterations|MAX_STEPS|attempts\s*>=|limit)/i.test(body)
  ) {
    flags.push('Loop termination guard removed')
  }
  if (
    /return\s+(?:true|\{\s*verified:\s*true\s*\})\s*;?/.test(body) &&
    /(?:verifySignature|hmac|timingSafeEqual|webhookSecret)/i.test(old) &&
    !/(?:verifySignature|hmac|timingSafeEqual)/i.test(body)
  ) {
    flags.push('Verification bypass detected')
  }
  return flags
}

export function formatFailureExplanation(reason: string): string {
  const clean = reason.replace(/\x1b\[[0-9;]*m/g, '')
  const missing = clean.match(/^[-] (?!Expected (?:substring|string)\s*-)([^\n]+)$/m)
  if (missing && /Expected substring/.test(clean)) {
    return `The page should include “${missing[1]}”. That text was missing after the change.`
  }
  const expected = clean.match(/^\s*Expected(?: string| substring)?:\s*(.+)$/im)
  const received = clean.match(/^\s*Received(?: string| substring)?:\s*(.+)$/im)
  if (expected && received) {
    return `The check expected ${expected[1]} and observed ${received[1]}.`
  }
  return clean.split(/\n\s*>\s*\d/)[0].slice(0, 600)
}

export interface ParsedSpecSummary {
  titles: string[]
  assertionCount: number
  error?: string
}

export interface CustomSpecEvaluation {
  verdict: 'passed' | 'regression' | 'inconclusive'
  reason?: string
  tests: Array<{ title: string; state: 'pass' | 'assertion' | 'inconclusive'; error?: string }>
}

interface VirtualLocator {
  readonly __isLocator: true
  readonly selector: string
  click: () => Promise<void>
  fill: (value: string) => Promise<void>
  textContent: () => Promise<string>
  innerText: () => Promise<string>
  inputValue: () => Promise<string>
  isVisible: () => Promise<boolean>
  isDisabled: () => Promise<boolean>
  getCss: (prop: string) => string
}

interface VirtualResponse {
  ok: () => boolean
  status: () => number
  text: () => Promise<string>
  json: () => Promise<unknown>
}

interface VirtualFixtures {
  page: {
    goto: (url: string) => Promise<void>
    locator: (selector: string) => VirtualLocator
    getByText: (text: string | RegExp) => VirtualLocator
    getByRole: (role: string, opts?: { name?: string | RegExp }) => VirtualLocator
    click: (selector: string) => Promise<void>
    fill: (selector: string, value: string) => Promise<void>
    waitForTimeout: (ms: number) => Promise<void>
  }
  request: {
    get: (url: string) => Promise<VirtualResponse>
    post: (url: string, opts?: { data?: unknown }) => Promise<VirtualResponse>
  }
}

function stripSpecImports(code: string): string {
  return code
    .replace(/^\s*import\s+[\s\S]*?from\s+['"][^'"]+['"]\s*;?\s*$/gm, '')
    .replace(/^\s*import\s+['"][^'"]+['"]\s*;?\s*$/gm, '')
    .replace(/^\s*export\s+/gm, '')
}

type RegisteredTest = { title: string; fn: (fixtures: VirtualFixtures) => Promise<void> | void }

function compileSpecTests(specCode: string): RegisteredTest[] {
  const cleaned = stripSpecImports(specCode).trim()
  if (!cleaned) return []

  const tests: RegisteredTest[] = []
  const prefixStack: string[] = []

  const registerTest = (title: string, fn: (fixtures: VirtualFixtures) => Promise<void> | void) => {
    const fullTitle = prefixStack.length ? `${prefixStack.join(' › ')} › ${title}` : title
    tests.push({ title: fullTitle, fn })
  }

  const testApi = Object.assign(registerTest, {
    describe: (name: string, fn: () => void) => {
      prefixStack.push(name)
      try {
        fn()
      } finally {
        prefixStack.pop()
      }
    },
    skip: (_title: string, _fn?: () => void) => {
      // Skipped tests are intentionally omitted
    },
    only: registerTest
  })

  const runner = new Function(
    'test',
    'expect',
    'window',
    'document',
    'globalThis',
    'fetch',
    'localStorage',
    'sessionStorage',
    'XMLHttpRequest',
    'WebSocket',
    `"use strict";\n${cleaned}`
  )

  runner(
    testApi,
    () => {
      throw new Error('Call expect(...) inside a test(...) block.')
    },
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined
  )

  return tests
}

export function inspectPlaywrightSpec(specCode: string): ParsedSpecSummary {
  const trimmed = specCode.trim()
  if (!trimmed) {
    return { titles: [], assertionCount: 0 }
  }
  const assertionCount = (trimmed.match(/\bexpect\s*\(/g) ?? []).length
  try {
    const compiled = compileSpecTests(trimmed)
    return {
      titles: compiled.map((t) => t.title),
      assertionCount
    }
  } catch (err) {
    return {
      titles: [],
      assertionCount,
      error: err instanceof Error ? err.message : 'Unable to parse Playwright spec.'
    }
  }
}

function createFieldnotesFixtures(pricingCode: string): VirtualFixtures {
  let items: number[] = []
  let code = ''
  let appliedCoupon = ''
  let gift = false
  let confirmed = false

  const computeQuote = () =>
    executePricingHandler(pricingCode, {
      coupon: appliedCoupon,
      items: items.length ? items : [0]
    })

  const getBodyText = (): string => {
    const quote = computeQuote()
    const total = items.length ? `⦻${quote.total}` : '⦻0'
    const saving = items.length && quote.discount ? `−⦻${quote.discount}` : '⦻0'
    const paid = confirmed ? `⦻${quote.total}` : ''
    const status = confirmed ? 'Order confirmed' : ''
    return [
      'Fieldnotes Store',
      `Cart ${items.length}`,
      'Notebook + Pen ⦻850',
      `Coupon ${code}`,
      `Saving ${saving}`,
      `Gift note ${gift ? 'Included' : 'Optional'}`,
      `Total ${total}`,
      'Confirm order →',
      status,
      paid
    ]
      .filter(Boolean)
      .join(' ')
  }

  const readSelectorText = (sel: string): string => {
    const s = sel.trim()
    const quote = computeQuote()
    if (s === '#count') return String(items.length)
    if (s === '#code') return code
    if (s === '#giftState') return gift ? 'Included' : 'Optional'
    if (s === '#status') return confirmed ? 'Order confirmed' : ''
    if (s === '#saving') return items.length === 0 ? '⦻0' : quote.discount ? `−⦻${quote.discount}` : '⦻0'
    if (s === '#total') return items.length === 0 ? '⦻0' : `⦻${quote.total}`
    if (s === '#paid') return confirmed ? `⦻${quote.total}` : ''
    if (s === '#pay') return 'Confirm order →'
    if (s === 'body' || s === 'main' || s === 'html') return getBodyText()
    return ''
  }

  const readSelectorCss = (sel: string, prop: string): string => {
    const s = sel.trim()
    const p = prop.trim().toLowerCase()
    if (s === '#pay' && (p === 'background-color' || p === 'background')) {
      const quote = computeQuote()
      return items.length > 0 ? normalizeCssColor(quote.color) : 'rgb(67, 68, 89)'
    }
    if (s === '#pay' && p === 'color') return 'rgb(255, 255, 255)'
    return ''
  }

  const makeLocator = (selector: string): VirtualLocator => ({
    __isLocator: true,
    selector,
    click: async () => {
      const s = selector.trim()
      if (s === '#add' || s.includes('add-all') || s === 'button[data-action="add"]') {
        items = items.length === 0 ? [500, 350] : [...items, 350]
      } else if (s === '#add-notebook' || s === '#addNotebook') {
        items = [...items, 500]
      } else if (s === '#add-pen' || s === '#addPen') {
        items = [...items, 350]
      } else if (s === '#apply' || s === '#applyCoupon') {
        appliedCoupon = code.trim()
      } else if (s === '#gift' || s === '#toggleGift') {
        gift = !gift
      } else if (s === '#pay' || s === '#confirm') {
        confirmed = true
      }
    },
    fill: async (value: string) => {
      const s = selector.trim()
      if (s === '#code' || s.includes('coupon')) {
        code = String(value)
      }
    },
    textContent: async () => readSelectorText(selector),
    innerText: async () => readSelectorText(selector),
    inputValue: async () => (selector.trim() === '#code' ? code : readSelectorText(selector)),
    isVisible: async () => {
      const s = selector.trim()
      if (s === '#paid' || s === '#status') return confirmed
      if (s.startsWith('text=')) {
        const needle = s.slice(5)
        return getBodyText().includes(needle)
      }
      return ['#count', '#code', '#giftState', '#saving', '#total', '#pay', '#add', '#apply', '#gift', 'body', 'main'].includes(s)
    },
    isDisabled: async () => selector.trim() === '#pay' && items.length === 0,
    getCss: (prop: string) => readSelectorCss(selector, prop)
  })

  return {
    page: {
      goto: async () => {
        items = []
        code = ''
        appliedCoupon = ''
        gift = false
        confirmed = false
      },
      locator: makeLocator,
      getByText: (text: string | RegExp) =>
        makeLocator(typeof text === 'string' ? `text=${text}` : 'body'),
      getByRole: (_role: string, opts?: { name?: string | RegExp }) => {
        const nameStr = typeof opts?.name === 'string' ? opts.name.toLowerCase() : opts?.name?.source.toLowerCase() ?? ''
        if (nameStr.includes('confirm') || nameStr.includes('pay')) return makeLocator('#pay')
        if (nameStr.includes('apply')) return makeLocator('#apply')
        if (nameStr.includes('gift')) return makeLocator('#gift')
        if (nameStr.includes('add')) return makeLocator('#add')
        return makeLocator('body')
      },
      click: async (selector: string) => makeLocator(selector).click(),
      fill: async (selector: string, value: string) => makeLocator(selector).fill(value),
      waitForTimeout: async () => {}
    },
    request: {
      get: async (url: string) => {
        const body = url.includes('robots.txt') ? 'User-agent: *\nAllow: /\n' : getBodyText()
        return {
          ok: () => true,
          status: () => 200,
          text: async () => body,
          json: async () => ({ status: 'ok' })
        }
      },
      post: async (url: string, opts?: { data?: unknown }) => {
        if (url.includes('/api/quote')) {
          const payload = (opts?.data ?? { coupon: appliedCoupon, items: items.length ? items : [500, 350] }) as {
            coupon?: string
            items?: number[]
          }
          const out = executePricingHandler(pricingCode, {
            coupon: payload.coupon ?? '',
            items: Array.isArray(payload.items) ? payload.items : [500, 350]
          })
          return {
            ok: () => true,
            status: () => 200,
            text: async () => JSON.stringify(out),
            json: async () => out
          }
        }
        return {
          ok: () => false,
          status: () => 404,
          text: async () => 'Not found',
          json: async () => ({ error: 'Not found' })
        }
      }
    }
  }
}

function createMandirFixtures(includeContentSignal: boolean): VirtualFixtures {
  const robotsTxt = includeContentSignal
    ? 'User-agent: *\nAllow: /\nContent-Signal: search=yes, ai-input=yes\n'
    : 'User-agent: *\nAllow: /\n'
  const heroText = 'Mandir Studio · Sacred architecture & acoustic sanctuary'

  const makeLocator = (selector: string): VirtualLocator => ({
    __isLocator: true,
    selector,
    click: async () => {},
    fill: async () => {},
    textContent: async () => {
      const s = selector.trim()
      if (s === 'h1' || s === '.hero' || s === '#hero') return 'Mandir Studio'
      if (s === 'body' || s === 'main' || s === 'html') return heroText
      return ''
    },
    innerText: async () => {
      const s = selector.trim()
      if (s === 'h1' || s === '.hero' || s === '#hero') return 'Mandir Studio'
      if (s === 'body' || s === 'main' || s === 'html') return heroText
      return ''
    },
    inputValue: async () => '',
    isVisible: async () => {
      const s = selector.trim()
      if (s.startsWith('text=')) return heroText.includes(s.slice(5))
      return ['h1', '.hero', '#hero', 'body', 'main', 'header', 'nav'].includes(s)
    },
    isDisabled: async () => false,
    getCss: () => ''
  })

  return {
    page: {
      goto: async () => {},
      locator: makeLocator,
      getByText: (text: string | RegExp) => makeLocator(typeof text === 'string' ? `text=${text}` : 'body'),
      getByRole: (role: string) => makeLocator(role === 'heading' ? 'h1' : 'body'),
      click: async () => {},
      fill: async () => {},
      waitForTimeout: async () => {}
    },
    request: {
      get: async (url: string) => {
        if (url.includes('robots.txt')) {
          return {
            ok: () => true,
            status: () => 200,
            text: async () => robotsTxt,
            json: async () => ({})
          }
        }
        return {
          ok: () => true,
          status: () => 200,
          text: async () => `<html><body><h1>Mandir Studio</h1><p>${heroText}</p></body></html>`,
          json: async () => ({})
        }
      },
      post: async () => ({
        ok: () => false,
        status: () => 405,
        text: async () => 'Method Not Allowed',
        json: async () => ({})
      })
    }
  }
}

function isVirtualLocator(val: unknown): val is VirtualLocator {
  return Boolean(val && typeof val === 'object' && (val as VirtualLocator).__isLocator === true)
}

function matchesExpected(actual: string, expected: string | RegExp, substring = false): boolean {
  if (expected instanceof RegExp) return expected.test(actual)
  return substring ? actual.includes(expected) : actual === expected
}

interface ExpectMatchers {
  toHaveText: (expected: string | RegExp) => Promise<void>
  toContainText: (expected: string | RegExp) => Promise<void>
  toHaveValue: (expected: string | RegExp) => Promise<void>
  toHaveCSS: (prop: string, expected: string | RegExp) => Promise<void>
  toBeVisible: () => Promise<void>
  toBeHidden: () => Promise<void>
  toBeDisabled: () => Promise<void>
  toBeEnabled: () => Promise<void>
  toBe: (expected: unknown) => void
  toEqual: (expected: unknown) => void
  toContain: (expected: string) => void
  toMatch: (expected: string | RegExp) => void
  toBeTruthy: () => void
  toBeFalsy: () => void
  toBeGreaterThan: (expected: number) => void
  toBeLessThan: (expected: number) => void
  not?: ExpectMatchers
}

function createExpect(actual: unknown, negated = false): ExpectMatchers {
  const assertPass = (ok: boolean, message: string) => {
    const pass = negated ? !ok : ok
    if (!pass) {
      throw new Error(message)
    }
  }

  const matchers: ExpectMatchers = {
    async toHaveText(expected: string | RegExp) {
      if (!isVirtualLocator(actual)) throw new Error('expect(locator).toHaveText requires a page.locator(...)')
      const received = await actual.textContent()
      const ok = matchesExpected(received, expected, false)
      assertPass(
        ok,
        `Error: expect(locator).${negated ? 'not.' : ''}toHaveText(expected) failed\nLocator: locator('${actual.selector}')\nExpected string: ${JSON.stringify(String(expected))}\nReceived string: ${JSON.stringify(received)}`
      )
    },
    async toContainText(expected: string | RegExp) {
      if (!isVirtualLocator(actual)) throw new Error('expect(locator).toContainText requires a page.locator(...)')
      const received = await actual.textContent()
      const ok = matchesExpected(received, expected, true)
      assertPass(
        ok,
        `Error: expect(locator).${negated ? 'not.' : ''}toContainText(expected) failed\nLocator: locator('${actual.selector}')\nExpected substring: ${JSON.stringify(String(expected))}\nReceived string: ${JSON.stringify(received)}`
      )
    },
    async toHaveValue(expected: string | RegExp) {
      if (!isVirtualLocator(actual)) throw new Error('expect(locator).toHaveValue requires a page.locator(...)')
      const received = await actual.inputValue()
      const ok = matchesExpected(received, expected, false)
      assertPass(
        ok,
        `Error: expect(locator).${negated ? 'not.' : ''}toHaveValue(expected) failed\nLocator: locator('${actual.selector}')\nExpected string: ${JSON.stringify(String(expected))}\nReceived string: ${JSON.stringify(received)}`
      )
    },
    async toHaveCSS(prop: string, expected: string | RegExp) {
      if (!isVirtualLocator(actual)) throw new Error('expect(locator).toHaveCSS requires a page.locator(...)')
      const received = actual.getCss(prop)
      const normalizedExpected = typeof expected === 'string' ? normalizeCssColor(expected) : expected
      const ok = matchesExpected(received, normalizedExpected, false)
      assertPass(
        ok,
        `Error: expect(locator).${negated ? 'not.' : ''}toHaveCSS('${prop}', expected) failed\nLocator: locator('${actual.selector}')\nExpected string: ${JSON.stringify(String(normalizedExpected))}\nReceived string: ${JSON.stringify(received)}`
      )
    },
    async toBeVisible() {
      if (!isVirtualLocator(actual)) throw new Error('expect(locator).toBeVisible requires a page.locator(...)')
      const visible = await actual.isVisible()
      assertPass(
        visible,
        `Error: expect(locator).${negated ? 'not.' : ''}toBeVisible() failed\nLocator: locator('${actual.selector}')\nExpected: ${negated ? 'hidden' : 'visible'}\nReceived: ${visible ? 'visible' : 'hidden'}`
      )
    },
    async toBeHidden() {
      if (!isVirtualLocator(actual)) throw new Error('expect(locator).toBeHidden requires a page.locator(...)')
      const visible = await actual.isVisible()
      assertPass(
        !visible,
        `Error: expect(locator).${negated ? 'not.' : ''}toBeHidden() failed\nLocator: locator('${actual.selector}')\nExpected: ${negated ? 'visible' : 'hidden'}\nReceived: ${visible ? 'visible' : 'hidden'}`
      )
    },
    async toBeDisabled() {
      if (!isVirtualLocator(actual)) throw new Error('expect(locator).toBeDisabled requires a page.locator(...)')
      const disabled = await actual.isDisabled()
      assertPass(
        disabled,
        `Error: expect(locator).${negated ? 'not.' : ''}toBeDisabled() failed\nLocator: locator('${actual.selector}')\nExpected: disabled\nReceived: ${disabled ? 'disabled' : 'enabled'}`
      )
    },
    async toBeEnabled() {
      if (!isVirtualLocator(actual)) throw new Error('expect(locator).toBeEnabled requires a page.locator(...)')
      const disabled = await actual.isDisabled()
      assertPass(
        !disabled,
        `Error: expect(locator).${negated ? 'not.' : ''}toBeEnabled() failed\nLocator: locator('${actual.selector}')\nExpected: enabled\nReceived: ${disabled ? 'disabled' : 'enabled'}`
      )
    },
    toBe(expected: unknown) {
      assertPass(
        Object.is(actual, expected),
        `Error: expect(received).${negated ? 'not.' : ''}toBe(expected)\nExpected: ${JSON.stringify(expected)}\nReceived: ${JSON.stringify(actual)}`
      )
    },
    toEqual(expected: unknown) {
      assertPass(
        JSON.stringify(actual) === JSON.stringify(expected),
        `Error: expect(received).${negated ? 'not.' : ''}toEqual(expected)\nExpected: ${JSON.stringify(expected)}\nReceived: ${JSON.stringify(actual)}`
      )
    },
    toContain(expected: string) {
      const ok =
        typeof actual === 'string'
          ? actual.includes(expected)
          : Array.isArray(actual)
            ? actual.includes(expected)
            : false
      assertPass(
        ok,
        `Error: expect(received).${negated ? 'not.' : ''}toContain(expected)\nExpected substring: ${JSON.stringify(expected)}\nReceived string: ${JSON.stringify(actual)}\n- ${expected}`
      )
    },
    toMatch(expected: string | RegExp) {
      const received = String(actual)
      const ok = expected instanceof RegExp ? expected.test(received) : received.includes(expected)
      assertPass(
        ok,
        `Error: expect(received).${negated ? 'not.' : ''}toMatch(expected)\nExpected: ${String(expected)}\nReceived: ${JSON.stringify(received)}`
      )
    },
    toBeTruthy() {
      assertPass(
        Boolean(actual),
        `Error: expect(received).${negated ? 'not.' : ''}toBeTruthy()\nExpected: truthy\nReceived: ${JSON.stringify(actual)}`
      )
    },
    toBeFalsy() {
      assertPass(
        !actual,
        `Error: expect(received).${negated ? 'not.' : ''}toBeFalsy()\nExpected: falsy\nReceived: ${JSON.stringify(actual)}`
      )
    },
    toBeGreaterThan(expected: number) {
      assertPass(
        typeof actual === 'number' && actual > expected,
        `Error: expect(received).${negated ? 'not.' : ''}toBeGreaterThan(${expected})\nReceived: ${JSON.stringify(actual)}`
      )
    },
    toBeLessThan(expected: number) {
      assertPass(
        typeof actual === 'number' && actual < expected,
        `Error: expect(received).${negated ? 'not.' : ''}toBeLessThan(${expected})\nReceived: ${JSON.stringify(actual)}`
      )
    }
  }

  return negated ? matchers : { ...matchers, not: createExpect(actual, true) }
}

async function runTestsOnFixtures(
  specCode: string,
  createFixtures: () => VirtualFixtures
): Promise<Array<{ title: string; ok: boolean; error?: string }>> {
  const cleaned = stripSpecImports(specCode).trim()
  const registered: RegisteredTest[] = []
  const prefixStack: string[] = []

  const registerTest = (title: string, fn: (fixtures: VirtualFixtures) => Promise<void> | void) => {
    const fullTitle = prefixStack.length ? `${prefixStack.join(' › ')} › ${title}` : title
    registered.push({ title: fullTitle, fn })
  }

  const testApi = Object.assign(registerTest, {
    describe: (name: string, fn: () => void) => {
      prefixStack.push(name)
      try {
        fn()
      } finally {
        prefixStack.pop()
      }
    },
    skip: (_title: string, _fn?: () => void) => {},
    only: registerTest
  })

  const runner = new Function(
    'test',
    'expect',
    'window',
    'document',
    'globalThis',
    'fetch',
    'localStorage',
    'sessionStorage',
    'XMLHttpRequest',
    'WebSocket',
    `"use strict";\n${cleaned}`
  )

  runner(
    testApi,
    (val: unknown) => createExpect(val, false),
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined
  )

  const outcomes: Array<{ title: string; ok: boolean; error?: string }> = []
  for (const t of registered) {
    const fixtures = createFixtures()
    try {
      await t.fn(fixtures)
      outcomes.push({ title: t.title, ok: true })
    } catch (err) {
      outcomes.push({
        title: t.title,
        ok: false,
        error: err instanceof Error ? err.message : String(err)
      })
    }
  }
  return outcomes
}

export async function evaluateCustomPlaywrightSpec(
  projectId: string,
  presetId: string,
  specCode: string,
  liveCandidatePricingCode?: string
): Promise<CustomSpecEvaluation> {
  if (presetId === 'fixture-changed') {
    return {
      verdict: 'inconclusive',
      reason: 'Test, fixture or configuration changed. Select revisions with common test inputs.',
      tests: []
    }
  }

  const inspected = inspectPlaywrightSpec(specCode)
  if (inspected.error) {
    return {
      verdict: 'inconclusive',
      reason: `Custom Playwright spec error: ${inspected.error}`,
      tests: []
    }
  }
  if (inspected.titles.length === 0) {
    return {
      verdict: 'inconclusive',
      reason: 'No test(...) blocks found in custom spec. Define at least one Playwright test(...) with expect(...) assertions.',
      tests: []
    }
  }

  let makeBase: () => VirtualFixtures
  let makeCandidate: () => VirtualFixtures

  if (projectId === 'mandir') {
    const baseHasSignal = presetId !== 'pilot-incomplete'
    const candHasSignal = presetId === 'pilot-fixed' || presetId === 'pilot-incomplete'
    makeBase = () => createMandirFixtures(baseHasSignal)
    makeCandidate = () => createMandirFixtures(candHasSignal)
  } else {
    const candCode =
      presetId === 'shadow-live' && liveCandidatePricingCode
        ? liveCandidatePricingCode
        : presetId === 'fixed-checkout'
          ? FIXED_PRICING_CODE
          : BUGGY_PRICING_CODE
    makeBase = () => createFieldnotesFixtures(BASE_PRICING_CODE)
    makeCandidate = () => createFieldnotesFixtures(candCode)
  }

  const baseResults = await runTestsOnFixtures(specCode, makeBase)
  const candResults = await runTestsOnFixtures(specCode, makeCandidate)

  const tests: CustomSpecEvaluation['tests'] = []
  let firstBaselineError: string | undefined
  let firstCandidateError: string | undefined

  for (let i = 0; i < baseResults.length; i++) {
    const b = baseResults[i]
    const c = candResults[i]
    if (!b.ok) {
      if (!firstBaselineError) firstBaselineError = `Baseline failed: ${b.error ?? 'Unknown error'}`
      tests.push({ title: b.title, state: 'inconclusive', error: b.error })
    } else if (!c.ok) {
      if (!firstCandidateError) firstCandidateError = c.error ?? 'Assertion failed'
      tests.push({ title: b.title, state: 'assertion', error: c.error })
    } else {
      tests.push({ title: b.title, state: 'pass' })
    }
  }

  if (firstBaselineError) {
    return { verdict: 'inconclusive', reason: firstBaselineError, tests }
  }
  if (firstCandidateError) {
    return { verdict: 'regression', reason: firstCandidateError, tests }
  }
  return { verdict: 'passed', tests }
}

