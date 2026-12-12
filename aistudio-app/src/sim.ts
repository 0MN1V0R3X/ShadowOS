import { BASE_PRICING_CODE, type TimelineEntry } from './scenarios'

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
  if (/auth|session|payment|billing|checkout|pricing|config|package\.json|migration/i.test(entry.file)) {
    flags.push('Sensitive file name')
  }
  if (/amount\s*-\s*amount|\breturn\s+0\s*;?/.test(body) && !/amount\s*-\s*amount|\breturn\s+0\s*;?/.test(old)) {
    flags.push('Zeroed total calculation')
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
  const received = clean.match(/^\s*Received(?: string)?:\s*(.+)$/im)
  if (expected && received) {
    return `The check expected ${expected[1]} and observed ${received[1]}.`
  }
  return clean.split(/\n\s*>\s*\d/)[0].slice(0, 600)
}
