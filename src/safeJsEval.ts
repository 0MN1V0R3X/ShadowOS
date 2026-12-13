/**
 * Lightweight, synchronous + async CSP-safe JavaScript evaluator.
 * Replaces `new Function` / `eval` so ShadowOS Gate and custom Playwright specs
 * run strictly under `Content-Security-Policy: script-src 'self'` without `unsafe-eval`.
 */

type TokKind =
  | 'num'
  | 'str'
  | 'tpl'
  | 'regex'
  | 'id'
  | 'op'
  | 'punc'
  | 'eof'

interface Token {
  kind: TokKind
  value: string
  parts?: Array<{ text: string } | { expr: string }>
  flags?: string
}

const REGEX_PREV_OPS = new Set([
  '=',
  '+=',
  '-=',
  '*=',
  '/=',
  '(',
  '[',
  '{',
  ',',
  ';',
  ':',
  '?',
  '!',
  '==',
  '!=',
  '===',
  '!==',
  '<',
  '<=',
  '>',
  '>=',
  '&&',
  '||',
  '??',
  '+',
  '-',
  '*',
  '/',
  '%',
  '=>'
])
const REGEX_PREV_KEYWORDS = new Set(['return', 'throw', 'case', 'typeof', 'await'])

function tokenize(src: string): Token[] {
  const tokens: Token[] = []
  let i = 0
  const len = src.length

  const readEscape = (): string => {
    const ch = src[i++]
    if (ch === 'n') return '\n'
    if (ch === 'r') return '\r'
    if (ch === 't') return '\t'
    if (ch === '\\' || ch === "'" || ch === '"' || ch === '`') return ch
    if (ch === 'u' && src.slice(i, i + 4).match(/^[0-9a-fA-F]{4}$/)) {
      const code = parseInt(src.slice(i, i + 4), 16)
      i += 4
      return String.fromCharCode(code)
    }
    return ch
  }

  while (i < len) {
    const c = src[i]
    if (/\s/.test(c)) {
      i++
      continue
    }
    if (c === '/' && src[i + 1] === '/') {
      i += 2
      while (i < len && src[i] !== '\n') i++
      continue
    }
    if (c === '/' && src[i + 1] === '*') {
      i += 2
      while (i < len && !(src[i] === '*' && src[i + 1] === '/')) i++
      i += 2
      continue
    }

    // String literal
    if (c === "'" || c === '"') {
      const quote = c
      i++
      let val = ''
      while (i < len && src[i] !== quote) {
        if (src[i] === '\\') {
          i++
          val += readEscape()
        } else {
          val += src[i++]
        }
      }
      if (i >= len) throw new SyntaxError('Unterminated string literal.')
      i++
      tokens.push({ kind: 'str', value: val })
      continue
    }

    // Template literal
    if (c === '`') {
      i++
      const parts: Array<{ text: string } | { expr: string }> = []
      let text = ''
      while (i < len && src[i] !== '`') {
        if (src[i] === '\\') {
          i++
          text += readEscape()
        } else if (src[i] === '$' && src[i + 1] === '{') {
          if (text) parts.push({ text })
          text = ''
          i += 2
          let depth = 1
          let expr = ''
          while (i < len && depth > 0) {
            const ch = src[i]
            if (ch === '{') depth++
            else if (ch === '}') {
              depth--
              if (depth === 0) {
                i++
                break
              }
            }
            expr += src[i++]
          }
          parts.push({ expr })
        } else {
          text += src[i++]
        }
      }
      if (i >= len) throw new SyntaxError('Unterminated template literal.')
      if (text || parts.length === 0) parts.push({ text })
      i++
      tokens.push({ kind: 'tpl', value: '', parts })
      continue
    }

    // Regex literal when `/` starts an expression
    if (c === '/') {
      const prev = tokens.at(-1)
      const canStartRegex =
        !prev ||
        ((prev.kind === 'op' || prev.kind === 'punc') && REGEX_PREV_OPS.has(prev.value)) ||
        (prev.kind === 'id' && REGEX_PREV_KEYWORDS.has(prev.value))
      if (canStartRegex) {
        i++
        let pattern = ''
        let inClass = false
        while (i < len && (inClass || src[i] !== '/')) {
          if (src[i] === '\\' && i + 1 < len) {
            pattern += src[i] + src[i + 1]
            i += 2
            continue
          }
          if (src[i] === '[') inClass = true
          else if (src[i] === ']') inClass = false
          pattern += src[i++]
        }
        if (src[i] !== '/') throw new SyntaxError('Unterminated regular expression literal.')
        i++
        let flags = ''
        while (i < len && /[a-z]/i.test(src[i])) flags += src[i++]
        tokens.push({ kind: 'regex', value: pattern, flags })
        continue
      }
    }

    // Number
    if (/[0-9]/.test(c) || (c === '.' && /[0-9]/.test(src[i + 1] ?? ''))) {
      let raw = ''
      if (c === '0' && (src[i + 1] === 'x' || src[i + 1] === 'X')) {
        raw = src.slice(i, i + 2)
        i += 2
        while (i < len && /[0-9a-fA-F]/.test(src[i])) raw += src[i++]
      } else {
        while (i < len && /[0-9_]/.test(src[i])) {
          if (src[i] !== '_') raw += src[i]
          i++
        }
        if (src[i] === '.') {
          raw += src[i++]
          while (i < len && /[0-9_]/.test(src[i])) {
            if (src[i] !== '_') raw += src[i]
            i++
          }
        }
      }
      tokens.push({ kind: 'num', value: raw })
      continue
    }

    // Identifier
    if (/[A-Za-z_$]/.test(c)) {
      let id = ''
      while (i < len && /[A-Za-z0-9_$]/.test(src[i])) id += src[i++]
      tokens.push({ kind: 'id', value: id })
      continue
    }

    // 3-char operators
    const three = src.slice(i, i + 3)
    if (three === '===' || three === '!==' || three === '...') {
      tokens.push({ kind: three === '...' ? 'punc' : 'op', value: three })
      i += 3
      continue
    }

    // 2-char operators
    const two = src.slice(i, i + 2)
    if (
      two === '=>' ||
      two === '==' ||
      two === '!=' ||
      two === '<=' ||
      two === '>=' ||
      two === '&&' ||
      two === '||' ||
      two === '??' ||
      two === '?.' ||
      two === '++' ||
      two === '--' ||
      two === '+=' ||
      two === '-=' ||
      two === '*=' ||
      two === '/='
    ) {
      tokens.push({ kind: 'op', value: two })
      i += 2
      continue
    }

    // Single char punc/op
    if ('(){}[],.;:?'.includes(c)) {
      tokens.push({ kind: 'punc', value: c })
      i++
      continue
    }
    if ('+-*/%<>=!'.includes(c)) {
      tokens.push({ kind: 'op', value: c })
      i++
      continue
    }

    throw new SyntaxError(`Unexpected token character: ${c}`)
  }

  tokens.push({ kind: 'eof', value: '' })
  return tokens
}

type ParamPattern =
  | { kind: 'id'; name: string }
  | { kind: 'obj'; props: Array<{ key: string; alias: string }> }
  | { kind: 'arr'; names: string[] }

type Stmt =
  | { kind: 'block'; body: Stmt[] }
  | { kind: 'expr'; expr: Expr }
  | { kind: 'return'; expr?: Expr }
  | { kind: 'throw'; expr: Expr }
  | { kind: 'var'; decls: Array<{ pattern: ParamPattern; init?: Expr }> }
  | { kind: 'func'; name: string; params: ParamPattern[]; body: Stmt; isAsync: boolean }
  | { kind: 'if'; test: Expr; cons: Stmt; alt?: Stmt }
  | { kind: 'while'; test: Expr; body: Stmt }
  | { kind: 'for'; init?: Stmt; test?: Expr; update?: Expr; body: Stmt }
  | { kind: 'forOf'; pattern: ParamPattern; iterable: Expr; body: Stmt }
  | { kind: 'try'; block: Stmt; catchParam?: string; catchBlock?: Stmt; finallyBlock?: Stmt }
  | { kind: 'break' }
  | { kind: 'continue' }
  | { kind: 'empty' }

type Expr =
  | { kind: 'lit'; value: unknown }
  | { kind: 'tpl'; parts: Array<{ text: string } | { expr: Expr }> }
  | { kind: 'id'; name: string }
  | { kind: 'arr'; items: Array<{ spread?: boolean; expr: Expr }> }
  | { kind: 'obj'; props: Array<{ key?: string; spread?: boolean; value: Expr }> }
  | { kind: 'fn'; params: ParamPattern[]; body: Stmt; isAsync: boolean }
  | { kind: 'unary'; op: string; arg: Expr }
  | { kind: 'update'; op: '++' | '--'; arg: Expr; prefix: boolean }
  | { kind: 'new'; callee: Expr; args: Expr[] }
  | { kind: 'await'; arg: Expr }
  | { kind: 'bin'; op: string; left: Expr; right: Expr }
  | { kind: 'assign'; op: string; left: Expr; right: Expr }
  | { kind: 'cond'; test: Expr; cons: Expr; alt: Expr }
  | { kind: 'member'; obj: Expr; prop: Expr; computed: boolean; optional: boolean }
  | { kind: 'call'; callee: Expr; args: Expr[]; optional: boolean }

class Parser {
  private readonly tokens: Token[]
  private pos = 0

  constructor(tokens: Token[]) {
    this.tokens = tokens
  }

  private peek(offset = 0): Token {
    return this.tokens[this.pos + offset] ?? { kind: 'eof', value: '' }
  }

  private next(): Token {
    return this.tokens[this.pos++] ?? { kind: 'eof', value: '' }
  }

  private match(value: string, kind?: TokKind): boolean {
    const t = this.peek()
    if (t.value === value && (!kind || t.kind === kind)) {
      this.pos++
      return true
    }
    return false
  }

  private expect(value: string): Token {
    const t = this.next()
    if (t.value !== value) {
      throw new SyntaxError(`Expected '${value}', got '${t.value || 'EOF'}'.`)
    }
    return t
  }

  parseProgram(): Stmt[] {
    const body: Stmt[] = []
    while (this.peek().kind !== 'eof') {
      body.push(this.parseStatement())
    }
    return body
  }

  private parsePattern(): ParamPattern {
    if (this.match('{')) {
      const props: Array<{ key: string; alias: string }> = []
      while (!this.match('}')) {
        const keyTok = this.next()
        let alias = keyTok.value
        if (this.match(':')) alias = this.next().value
        props.push({ key: keyTok.value, alias })
        if (!this.match(',')) {
          this.expect('}')
          break
        }
      }
      return { kind: 'obj', props }
    }
    if (this.match('[')) {
      const names: string[] = []
      while (!this.match(']')) {
        names.push(this.next().value)
        if (!this.match(',')) {
          this.expect(']')
          break
        }
      }
      return { kind: 'arr', names }
    }
    const t = this.next()
    if (t.kind !== 'id') throw new SyntaxError(`Expected identifier, got '${t.value}'.`)
    return { kind: 'id', name: t.value }
  }

  private parseParamList(): ParamPattern[] {
    this.expect('(')
    const params: ParamPattern[] = []
    while (!this.match(')')) {
      params.push(this.parsePattern())
      if (this.match('=')) this.parseAssign()
      if (!this.match(',')) {
        this.expect(')')
        break
      }
    }
    return params
  }

  private parseStatement(): Stmt {
    const t = this.peek()
    if (t.value === ';') {
      this.next()
      return { kind: 'empty' }
    }
    if (t.value === '{') return this.parseBlock()
    if (t.kind === 'id' && t.value === 'export') {
      this.next()
      return this.parseStatement()
    }
    if (t.kind === 'id' && t.value === 'async' && this.peek(1).kind === 'id' && this.peek(1).value === 'function') {
      this.next()
      return this.parseFuncDecl(true)
    }
    if (t.kind === 'id' && t.value === 'function') {
      return this.parseFuncDecl(false)
    }
    if (t.kind === 'id' && (t.value === 'const' || t.value === 'let' || t.value === 'var')) {
      this.next()
      const decls: Array<{ pattern: ParamPattern; init?: Expr }> = []
      do {
        const pattern = this.parsePattern()
        const init = this.match('=') ? this.parseAssign() : undefined
        decls.push({ pattern, init })
      } while (this.match(','))
      this.match(';')
      return { kind: 'var', decls }
    }
    if (t.kind === 'id' && t.value === 'return') {
      this.next()
      const nextTok = this.peek()
      if (nextTok.value === ';' || nextTok.value === '}' || nextTok.kind === 'eof') {
        this.match(';')
        return { kind: 'return' }
      }
      const expr = this.parseExpr()
      this.match(';')
      return { kind: 'return', expr }
    }
    if (t.kind === 'id' && t.value === 'throw') {
      this.next()
      const expr = this.parseExpr()
      this.match(';')
      return { kind: 'throw', expr }
    }
    if (t.kind === 'id' && t.value === 'if') {
      this.next()
      this.expect('(')
      const test = this.parseExpr()
      this.expect(')')
      const cons = this.parseStatement()
      const alt = this.match('else', 'id') ? this.parseStatement() : undefined
      return { kind: 'if', test, cons, alt }
    }
    if (t.kind === 'id' && t.value === 'while') {
      this.next()
      this.expect('(')
      const test = this.parseExpr()
      this.expect(')')
      return { kind: 'while', test, body: this.parseStatement() }
    }
    if (t.kind === 'id' && t.value === 'for') {
      return this.parseFor()
    }
    if (t.kind === 'id' && t.value === 'try') {
      this.next()
      const block = this.parseBlock()
      let catchParam: string | undefined
      let catchBlock: Stmt | undefined
      let finallyBlock: Stmt | undefined
      if (this.match('catch', 'id')) {
        if (this.match('(')) {
          catchParam = this.next().value
          this.expect(')')
        }
        catchBlock = this.parseBlock()
      }
      if (this.match('finally', 'id')) {
        finallyBlock = this.parseBlock()
      }
      return { kind: 'try', block, catchParam, catchBlock, finallyBlock }
    }
    if (t.kind === 'id' && t.value === 'break') {
      this.next()
      this.match(';')
      return { kind: 'break' }
    }
    if (t.kind === 'id' && t.value === 'continue') {
      this.next()
      this.match(';')
      return { kind: 'continue' }
    }

    const expr = this.parseExpr()
    this.match(';')
    return { kind: 'expr', expr }
  }

  private parseFor(): Stmt {
    this.expect('for')
    this.expect('(')
    if (this.peek().kind === 'id' && ['const', 'let', 'var'].includes(this.peek().value) && this.peek(2).value === 'of') {
      this.next()
      const pattern = this.parsePattern()
      this.expect('of')
      const iterable = this.parseExpr()
      this.expect(')')
      return { kind: 'forOf', pattern, iterable, body: this.parseStatement() }
    }
    let init: Stmt | undefined
    if (!this.match(';')) {
      init = this.parseStatement()
    }
    const test = this.peek().value === ';' ? undefined : this.parseExpr()
    this.expect(';')
    const update = this.peek().value === ')' ? undefined : this.parseExpr()
    this.expect(')')
    return { kind: 'for', init, test, update, body: this.parseStatement() }
  }

  private parseBlock(): Stmt {
    this.expect('{')
    const body: Stmt[] = []
    while (!this.match('}')) {
      if (this.peek().kind === 'eof') throw new SyntaxError("Expected '}'.")
      body.push(this.parseStatement())
    }
    return { kind: 'block', body }
  }

  private parseFuncDecl(isAsync: boolean): Stmt {
    this.expect('function')
    const name = this.next().value
    const params = this.parseParamList()
    const body = this.parseBlock()
    return { kind: 'func', name, params, body, isAsync }
  }

  private parseExpr(): Expr {
    return this.parseAssign()
  }

  private parseAssign(): Expr {
    const arrow = this.tryParseArrowFunction()
    if (arrow) return arrow
    const left = this.parseCond()
    const t = this.peek()
    if (t.kind === 'op' && ['=', '+=', '-=', '*=', '/='].includes(t.value)) {
      this.next()
      return { kind: 'assign', op: t.value, left, right: this.parseAssign() }
    }
    return left
  }

  private tryParseArrowFunction(): Expr | null {
    const saved = this.pos
    try {
      let isAsync = false
      if (this.match('async', 'id')) isAsync = true
      if (this.peek().kind === 'id' && this.peek(1).value === '=>') {
        const paramName = this.next().value
        this.next()
        const body = this.peek().value === '{' ? this.parseBlock() : { kind: 'return' as const, expr: this.parseAssign() }
        return { kind: 'fn', params: [{ kind: 'id', name: paramName }], body, isAsync }
      }
      if (this.peek().value === '(') {
        const params = this.parseParamList()
        if (this.match('=>')) {
          const body = this.peek().value === '{' ? this.parseBlock() : { kind: 'return' as const, expr: this.parseAssign() }
          return { kind: 'fn', params, body, isAsync }
        }
      }
    } catch {
      // fall back to standard expression parsing
    }
    this.pos = saved
    return null
  }

  private parseCond(): Expr {
    let expr = this.parseNullish()
    if (this.match('?')) {
      const cons = this.parseAssign()
      this.expect(':')
      const alt = this.parseAssign()
      expr = { kind: 'cond', test: expr, cons, alt }
    }
    return expr
  }

  private parseNullish(): Expr {
    let left = this.parseOr()
    while (this.match('??')) left = { kind: 'bin', op: '??', left, right: this.parseOr() }
    return left
  }

  private parseOr(): Expr {
    let left = this.parseAnd()
    while (this.match('||')) left = { kind: 'bin', op: '||', left, right: this.parseAnd() }
    return left
  }

  private parseAnd(): Expr {
    let left = this.parseEq()
    while (this.match('&&')) left = { kind: 'bin', op: '&&', left, right: this.parseEq() }
    return left
  }

  private parseEq(): Expr {
    let left = this.parseRel()
    while (['===', '!==', '==', '!='].includes(this.peek().value)) {
      const op = this.next().value
      left = { kind: 'bin', op, left, right: this.parseRel() }
    }
    return left
  }

  private parseRel(): Expr {
    let left = this.parseAdd()
    while (['<', '<=', '>', '>='].includes(this.peek().value)) {
      const op = this.next().value
      left = { kind: 'bin', op, left, right: this.parseAdd() }
    }
    return left
  }

  private parseAdd(): Expr {
    let left = this.parseMul()
    while (['+', '-'].includes(this.peek().value)) {
      const op = this.next().value
      left = { kind: 'bin', op, left, right: this.parseMul() }
    }
    return left
  }

  private parseMul(): Expr {
    let left = this.parseUnary()
    while (['*', '/', '%'].includes(this.peek().value)) {
      const op = this.next().value
      left = { kind: 'bin', op, left, right: this.parseUnary() }
    }
    return left
  }

  private parseUnary(): Expr {
    const t = this.peek()
    if (t.kind === 'id' && t.value === 'await') {
      this.next()
      return { kind: 'await', arg: this.parseUnary() }
    }
    if (t.kind === 'id' && t.value === 'typeof') {
      this.next()
      return { kind: 'unary', op: 'typeof', arg: this.parseUnary() }
    }
    if (t.kind === 'id' && t.value === 'new') {
      this.next()
      const base = this.parseMemberOnly()
      const args: Expr[] = []
      if (this.match('(')) {
        while (!this.match(')')) {
          args.push(this.parseAssign())
          if (!this.match(',')) {
            this.expect(')')
            break
          }
        }
      }
      return { kind: 'new', callee: base, args }
    }
    if (t.value === '++' || t.value === '--') {
      this.next()
      return { kind: 'update', op: t.value, arg: this.parseUnary(), prefix: true }
    }
    if (t.value === '!' || t.value === '-' || t.value === '+') {
      this.next()
      return { kind: 'unary', op: t.value, arg: this.parseUnary() }
    }
    return this.parsePostfix()
  }

  private parseMemberOnly(): Expr {
    let expr = this.parsePrimary()
    while (this.peek().value === '.') {
      this.next()
      const prop = this.next().value
      expr = { kind: 'member', obj: expr, prop: { kind: 'lit', value: prop }, computed: false, optional: false }
    }
    return expr
  }

  private parsePostfix(): Expr {
    let expr = this.parsePrimary()
    while (true) {
      if (this.match('.')) {
        const prop = this.next().value
        expr = { kind: 'member', obj: expr, prop: { kind: 'lit', value: prop }, computed: false, optional: false }
      } else if (this.match('?.')) {
        if (this.match('[')) {
          const prop = this.parseExpr()
          this.expect(']')
          expr = { kind: 'member', obj: expr, prop, computed: true, optional: true }
        } else if (this.peek().value === '(') {
          expr = { kind: 'call', callee: expr, args: this.parseArgList(), optional: true }
        } else {
          const prop = this.next().value
          expr = { kind: 'member', obj: expr, prop: { kind: 'lit', value: prop }, computed: false, optional: true }
        }
      } else if (this.match('[')) {
        const prop = this.parseExpr()
        this.expect(']')
        expr = { kind: 'member', obj: expr, prop, computed: true, optional: false }
      } else if (this.peek().value === '(') {
        expr = { kind: 'call', callee: expr, args: this.parseArgList(), optional: false }
      } else if (this.peek().value === '++' || this.peek().value === '--') {
        const op = this.next().value as '++' | '--'
        expr = { kind: 'update', op, arg: expr, prefix: false }
      } else {
        break
      }
    }
    return expr
  }

  private parseArgList(): Expr[] {
    this.expect('(')
    const args: Expr[] = []
    while (!this.match(')')) {
      args.push(this.parseAssign())
      if (!this.match(',')) {
        this.expect(')')
        break
      }
    }
    return args
  }

  private parsePrimary(): Expr {
    const t = this.next()
    if (t.kind === 'num') return { kind: 'lit', value: Number(t.value) }
    if (t.kind === 'str') return { kind: 'lit', value: t.value }
    if (t.kind === 'regex') return { kind: 'lit', value: new RegExp(t.value, t.flags ?? '') }
    if (t.kind === 'tpl') {
      return {
        kind: 'tpl',
        parts: (t.parts ?? []).map((p) =>
          'text' in p ? p : { expr: new Parser(tokenize(p.expr)).parseExpr() }
        )
      }
    }
    if (t.kind === 'id') {
      if (t.value === 'true') return { kind: 'lit', value: true }
      if (t.value === 'false') return { kind: 'lit', value: false }
      if (t.value === 'null') return { kind: 'lit', value: null }
      if (t.value === 'undefined') return { kind: 'lit', value: undefined }
      if (t.value === 'async' && this.peek().kind === 'id' && this.peek().value === 'function') {
        this.next()
        const name = this.peek().kind === 'id' ? this.next().value : ''
        void name
        return { kind: 'fn', params: this.parseParamList(), body: this.parseBlock(), isAsync: true }
      }
      if (t.value === 'function') {
        if (this.peek().kind === 'id') this.next()
        return { kind: 'fn', params: this.parseParamList(), body: this.parseBlock(), isAsync: false }
      }
      return { kind: 'id', name: t.value }
    }
    if (t.value === '(') {
      const expr = this.parseExpr()
      this.expect(')')
      return expr
    }
    if (t.value === '[') {
      const items: Array<{ spread?: boolean; expr: Expr }> = []
      while (!this.match(']')) {
        const spread = this.match('...')
        items.push({ spread, expr: this.parseAssign() })
        if (!this.match(',')) {
          this.expect(']')
          break
        }
      }
      return { kind: 'arr', items }
    }
    if (t.value === '{') {
      const props: Array<{ key?: string; spread?: boolean; value: Expr }> = []
      while (!this.match('}')) {
        if (this.match('...')) {
          props.push({ spread: true, value: this.parseAssign() })
        } else {
          const k = this.next()
          if (this.match(':')) {
            props.push({ key: k.value, value: this.parseAssign() })
          } else {
            props.push({ key: k.value, value: { kind: 'id', name: k.value } })
          }
        }
        if (!this.match(',')) {
          this.expect('}')
          break
        }
      }
      return { kind: 'obj', props }
    }

    throw new SyntaxError(`Unexpected token '${t.value}'.`)
  }
}

interface EnvFrame {
  parent: EnvFrame | null
  vars: Map<string, unknown>
}

class ReturnSignal {
  readonly value: unknown
  constructor(value: unknown) {
    this.value = value
  }
}

class BreakSignal {}
class ContinueSignal {}

const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype'])

function safeGet(target: unknown, key: PropertyKey): unknown {
  if (target === null || target === undefined) {
    throw new TypeError(`Cannot read properties of ${String(target)} (reading '${String(key)}')`)
  }
  const keyStr = String(key)
  if (FORBIDDEN_KEYS.has(keyStr)) {
    throw new Error(`Access to '${keyStr}' is restricted in sandbox.`)
  }
  return (target as Record<PropertyKey, unknown>)[key]
}

function safeSet(target: unknown, key: PropertyKey, value: unknown): unknown {
  if (target === null || target === undefined) {
    throw new TypeError(`Cannot set properties of ${String(target)}`)
  }
  const keyStr = String(key)
  if (FORBIDDEN_KEYS.has(keyStr)) {
    throw new Error(`Mutation of '${keyStr}' is restricted in sandbox.`)
  }
  ;(target as Record<PropertyKey, unknown>)[key] = value
  return value
}

export function evaluateSandboxedJs(source: string, globals: Record<string, unknown>, maxSteps = 25000): Map<string, unknown> {
  const ast = new Parser(tokenize(source)).parseProgram()
  let steps = 0

  const rootEnv: EnvFrame = {
    parent: null,
    vars: new Map<string, unknown>([
      ['JSON', JSON],
      ['Math', Math],
      ['Number', Number],
      ['String', String],
      ['Boolean', Boolean],
      ['Array', Array],
      ['Object', Object],
      ['Error', Error],
      ['RegExp', RegExp],
      ...Object.entries(globals)
    ])
  }

  const tick = () => {
    steps += 1
    if (steps > maxSteps) {
      throw new Error('Execution step limit exceeded in browser sandbox.')
    }
  }

  const lookup = (env: EnvFrame, name: string): unknown => {
    let cur: EnvFrame | null = env
    while (cur) {
      if (cur.vars.has(name)) return cur.vars.get(name)
      cur = cur.parent
    }
    throw new ReferenceError(`${name} is not defined`)
  }

  const assignVar = (env: EnvFrame, name: string, value: unknown): unknown => {
    let cur: EnvFrame | null = env
    while (cur) {
      if (cur.vars.has(name)) {
        cur.vars.set(name, value)
        return value
      }
      cur = cur.parent
    }
    throw new ReferenceError(`${name} is not defined`)
  }

  const bindPattern = (env: EnvFrame, pattern: ParamPattern, value: unknown): void => {
    if (pattern.kind === 'id') {
      env.vars.set(pattern.name, value)
    } else if (pattern.kind === 'obj') {
      const obj = (value ?? {}) as Record<string, unknown>
      for (const p of pattern.props) {
        env.vars.set(p.alias, safeGet(obj, p.key))
      }
    } else if (pattern.kind === 'arr') {
      const arr = Array.isArray(value) ? value : []
      pattern.names.forEach((n, idx) => env.vars.set(n, arr[idx]))
    }
  }

  const makeCallable = (
    closureEnv: EnvFrame,
    params: ParamPattern[],
    body: Stmt,
    isAsync: boolean
  ): ((...args: unknown[]) => unknown) => {
    return (...args: unknown[]) => {
      const fnEnv: EnvFrame = { parent: closureEnv, vars: new Map() }
      params.forEach((p, idx) => bindPattern(fnEnv, p, args[idx]))
      if (!isAsync) {
        const res = evalStmtSync(body, fnEnv)
        return res instanceof ReturnSignal ? res.value : undefined
      }
      return (async () => {
        const res = await evalStmtAsync(body, fnEnv)
        return res instanceof ReturnSignal ? res.value : undefined
      })()
    }
  }

  const hoistFunctions = (stmts: Stmt[], env: EnvFrame): void => {
    for (const s of stmts) {
      if (s.kind === 'func') {
        env.vars.set(s.name, makeCallable(env, s.params, s.body, s.isAsync))
      }
    }
  }

  const applyBinary = (op: string, l: unknown, r: unknown): unknown => {
    switch (op) {
      case '+': return (l as number) + (r as number)
      case '-': return (l as number) - (r as number)
      case '*': return (l as number) * (r as number)
      case '/': return (l as number) / (r as number)
      case '%': return (l as number) % (r as number)
      case '===': return l === r
      case '!==': return l !== r
      case '==': return l == r
      case '!=': return l != r
      case '<': return (l as number) < (r as number)
      case '<=': return (l as number) <= (r as number)
      case '>': return (l as number) > (r as number)
      case '>=': return (l as number) >= (r as number)
      default: throw new Error(`Unsupported operator: ${op}`)
    }
  }

  const evalCallSync = (expr: Extract<Expr, { kind: 'call' }>, env: EnvFrame): unknown => {
    const args = expr.args.map((a) => evalExprSync(a, env))
    if (expr.callee.kind === 'member') {
      const obj = evalExprSync(expr.callee.obj, env)
      if ((obj === null || obj === undefined) && (expr.callee.optional || expr.optional)) return undefined
      const key = expr.callee.computed ? evalExprSync(expr.callee.prop, env) : (expr.callee.prop as { value: unknown }).value
      const fn = safeGet(obj, key as PropertyKey)
      if (fn == null && expr.optional) return undefined
      if (typeof fn !== 'function') throw new TypeError(`${String(key)} is not a function`)
      return fn.apply(obj, args)
    }
    const fn = evalExprSync(expr.callee, env)
    if (fn == null && expr.optional) return undefined
    if (typeof fn !== 'function') throw new TypeError('Callee is not a function')
    return fn(...args)
  }

  const evalExprSync = (expr: Expr, env: EnvFrame): unknown => {
    tick()
    switch (expr.kind) {
      case 'lit': return expr.value
      case 'id': return lookup(env, expr.name)
      case 'tpl': {
        let out = ''
        for (const p of expr.parts) {
          out += 'text' in p ? p.text : String(evalExprSync(p.expr, env) ?? '')
        }
        return out
      }
      case 'arr': {
        const arr: unknown[] = []
        for (const item of expr.items) {
          if (item.spread) {
            const v = evalExprSync(item.expr, env)
            if (Array.isArray(v)) arr.push(...v)
          } else {
            arr.push(evalExprSync(item.expr, env))
          }
        }
        return arr
      }
      case 'obj': {
        const obj: Record<string, unknown> = {}
        for (const p of expr.props) {
          if (p.spread) {
            const srcObj = evalExprSync(p.value, env)
            if (srcObj && typeof srcObj === 'object') Object.assign(obj, srcObj)
          } else if (p.key) {
            safeSet(obj, p.key, evalExprSync(p.value, env))
          }
        }
        return obj
      }
      case 'fn':
        return makeCallable(env, expr.params, expr.body, expr.isAsync)
      case 'unary': {
        if (expr.op === 'typeof') {
          if (expr.arg.kind === 'id') {
            try { return typeof lookup(env, expr.arg.name) } catch { return 'undefined' }
          }
          return typeof evalExprSync(expr.arg, env)
        }
        const v = evalExprSync(expr.arg, env)
        if (expr.op === '!') return !v
        if (expr.op === '-') return -(v as number)
        if (expr.op === '+') return +(v as number)
        return undefined
      }
      case 'update': {
        if (expr.arg.kind !== 'id') throw new Error('Unsupported update target')
        const cur = Number(lookup(env, expr.arg.name))
        const nextVal = expr.op === '++' ? cur + 1 : cur - 1
        assignVar(env, expr.arg.name, nextVal)
        return expr.prefix ? nextVal : cur
      }
      case 'new': {
        const Ctor = evalExprSync(expr.callee, env) as new (...a: unknown[]) => unknown
        const args = expr.args.map((a) => evalExprSync(a, env))
        return new Ctor(...args)
      }
      case 'await':
        return evalExprSync(expr.arg, env)
      case 'cond':
        return evalExprSync(expr.test, env) ? evalExprSync(expr.cons, env) : evalExprSync(expr.alt, env)
      case 'bin': {
        if (expr.op === '&&') {
          const l = evalExprSync(expr.left, env)
          return l ? evalExprSync(expr.right, env) : l
        }
        if (expr.op === '||') {
          const l = evalExprSync(expr.left, env)
          return l ? l : evalExprSync(expr.right, env)
        }
        if (expr.op === '??') {
          const l = evalExprSync(expr.left, env)
          return l !== null && l !== undefined ? l : evalExprSync(expr.right, env)
        }
        return applyBinary(expr.op, evalExprSync(expr.left, env), evalExprSync(expr.right, env))
      }
      case 'member': {
        const obj = evalExprSync(expr.obj, env)
        if ((obj === null || obj === undefined) && expr.optional) return undefined
        const key = expr.computed ? evalExprSync(expr.prop, env) : (expr.prop as { value: unknown }).value
        return safeGet(obj, key as PropertyKey)
      }
      case 'call':
        return evalCallSync(expr, env)
      case 'assign': {
        const rhs = evalExprSync(expr.right, env)
        if (expr.left.kind === 'id') {
          const val =
            expr.op === '='
              ? rhs
              : applyBinary(expr.op.slice(0, 1), lookup(env, expr.left.name), rhs)
          return assignVar(env, expr.left.name, val)
        }
        if (expr.left.kind === 'member') {
          const obj = evalExprSync(expr.left.obj, env)
          const key = expr.left.computed ? evalExprSync(expr.left.prop, env) : (expr.left.prop as { value: unknown }).value
          const val =
            expr.op === '='
              ? rhs
              : applyBinary(expr.op.slice(0, 1), safeGet(obj, key as PropertyKey), rhs)
          return safeSet(obj, key as PropertyKey, val)
        }
        throw new Error('Invalid assignment target')
      }
    }
  }

  const evalStmtSync = (stmt: Stmt, env: EnvFrame): unknown => {
    tick()
    switch (stmt.kind) {
      case 'empty':
      case 'func':
        return undefined
      case 'expr':
        evalExprSync(stmt.expr, env)
        return undefined
      case 'return':
        return new ReturnSignal(stmt.expr ? evalExprSync(stmt.expr, env) : undefined)
      case 'throw':
        throw evalExprSync(stmt.expr, env)
      case 'break':
        return new BreakSignal()
      case 'continue':
        return new ContinueSignal()
      case 'var':
        for (const d of stmt.decls) {
          bindPattern(env, d.pattern, d.init ? evalExprSync(d.init, env) : undefined)
        }
        return undefined
      case 'block': {
        const blockEnv: EnvFrame = { parent: env, vars: new Map() }
        hoistFunctions(stmt.body, blockEnv)
        for (const s of stmt.body) {
          const sig = evalStmtSync(s, blockEnv)
          if (sig instanceof ReturnSignal || sig instanceof BreakSignal || sig instanceof ContinueSignal) {
            return sig
          }
        }
        return undefined
      }
      case 'if': {
        const branch = evalExprSync(stmt.test, env) ? stmt.cons : stmt.alt
        return branch ? evalStmtSync(branch, env) : undefined
      }
      case 'while': {
        while (evalExprSync(stmt.test, env)) {
          const sig = evalStmtSync(stmt.body, env)
          if (sig instanceof ReturnSignal) return sig
          if (sig instanceof BreakSignal) break
        }
        return undefined
      }
      case 'for': {
        const forEnv: EnvFrame = { parent: env, vars: new Map() }
        if (stmt.init) evalStmtSync(stmt.init, forEnv)
        while (!stmt.test || evalExprSync(stmt.test, forEnv)) {
          const sig = evalStmtSync(stmt.body, forEnv)
          if (sig instanceof ReturnSignal) return sig
          if (sig instanceof BreakSignal) break
          if (stmt.update) evalExprSync(stmt.update, forEnv)
        }
        return undefined
      }
      case 'forOf': {
        const iterable = evalExprSync(stmt.iterable, env) as Iterable<unknown>
        for (const item of iterable) {
          const loopEnv: EnvFrame = { parent: env, vars: new Map() }
          bindPattern(loopEnv, stmt.pattern, item)
          const sig = evalStmtSync(stmt.body, loopEnv)
          if (sig instanceof ReturnSignal) return sig
          if (sig instanceof BreakSignal) break
        }
        return undefined
      }
      case 'try': {
        try {
          return evalStmtSync(stmt.block, env)
        } catch (err) {
          if (stmt.catchBlock) {
            const cEnv: EnvFrame = { parent: env, vars: new Map() }
            if (stmt.catchParam) cEnv.vars.set(stmt.catchParam, err)
            return evalStmtSync(stmt.catchBlock, cEnv)
          }
          throw err
        } finally {
          if (stmt.finallyBlock) evalStmtSync(stmt.finallyBlock, env)
        }
      }
    }
  }

  const evalExprAsync = async (expr: Expr, env: EnvFrame): Promise<unknown> => {
    tick()
    switch (expr.kind) {
      case 'await':
        return await evalExprAsync(expr.arg, env)
      case 'lit':
      case 'id':
      case 'fn':
      case 'unary':
      case 'update':
      case 'new':
        return evalExprSync(expr, env)
      case 'tpl': {
        let out = ''
        for (const p of expr.parts) {
          out += 'text' in p ? p.text : String((await evalExprAsync(p.expr, env)) ?? '')
        }
        return out
      }
      case 'arr': {
        const arr: unknown[] = []
        for (const item of expr.items) {
          const v = await evalExprAsync(item.expr, env)
          if (item.spread && Array.isArray(v)) arr.push(...v)
          else if (!item.spread) arr.push(v)
        }
        return arr
      }
      case 'obj': {
        const obj: Record<string, unknown> = {}
        for (const p of expr.props) {
          if (p.spread) {
            const srcObj = await evalExprAsync(p.value, env)
            if (srcObj && typeof srcObj === 'object') Object.assign(obj, srcObj)
          } else if (p.key) {
            safeSet(obj, p.key, await evalExprAsync(p.value, env))
          }
        }
        return obj
      }
      case 'cond':
        return (await evalExprAsync(expr.test, env))
          ? await evalExprAsync(expr.cons, env)
          : await evalExprAsync(expr.alt, env)
      case 'bin': {
        if (expr.op === '&&') {
          const l = await evalExprAsync(expr.left, env)
          return l ? await evalExprAsync(expr.right, env) : l
        }
        if (expr.op === '||') {
          const l = await evalExprAsync(expr.left, env)
          return l ? l : await evalExprAsync(expr.right, env)
        }
        if (expr.op === '??') {
          const l = await evalExprAsync(expr.left, env)
          return l !== null && l !== undefined ? l : await evalExprAsync(expr.right, env)
        }
        return applyBinary(expr.op, await evalExprAsync(expr.left, env), await evalExprAsync(expr.right, env))
      }
      case 'member': {
        const obj = await evalExprAsync(expr.obj, env)
        if ((obj === null || obj === undefined) && expr.optional) return undefined
        const key = expr.computed ? await evalExprAsync(expr.prop, env) : (expr.prop as { value: unknown }).value
        return safeGet(obj, key as PropertyKey)
      }
      case 'call': {
        const args: unknown[] = []
        for (const a of expr.args) args.push(await evalExprAsync(a, env))
        if (expr.callee.kind === 'member') {
          const obj = await evalExprAsync(expr.callee.obj, env)
          if ((obj === null || obj === undefined) && (expr.callee.optional || expr.optional)) return undefined
          const key = expr.callee.computed ? await evalExprAsync(expr.callee.prop, env) : (expr.callee.prop as { value: unknown }).value
          const fn = safeGet(obj, key as PropertyKey)
          if (fn == null && expr.optional) return undefined
          if (typeof fn !== 'function') throw new TypeError(`${String(key)} is not a function`)
          return fn.apply(obj, args)
        }
        const fn = await evalExprAsync(expr.callee, env)
        if (fn == null && expr.optional) return undefined
        if (typeof fn !== 'function') throw new TypeError('Callee is not a function')
        return fn(...args)
      }
      case 'assign': {
        const rhs = await evalExprAsync(expr.right, env)
        if (expr.left.kind === 'id') {
          const val = expr.op === '=' ? rhs : applyBinary(expr.op.slice(0, 1), lookup(env, expr.left.name), rhs)
          return assignVar(env, expr.left.name, val)
        }
        if (expr.left.kind === 'member') {
          const obj = await evalExprAsync(expr.left.obj, env)
          const key = expr.left.computed ? await evalExprAsync(expr.left.prop, env) : (expr.left.prop as { value: unknown }).value
          const val = expr.op === '=' ? rhs : applyBinary(expr.op.slice(0, 1), safeGet(obj, key as PropertyKey), rhs)
          return safeSet(obj, key as PropertyKey, val)
        }
        throw new Error('Invalid assignment target')
      }
    }
  }

  const evalStmtAsync = async (stmt: Stmt, env: EnvFrame): Promise<unknown> => {
    tick()
    switch (stmt.kind) {
      case 'empty':
      case 'func':
        return undefined
      case 'expr':
        await evalExprAsync(stmt.expr, env)
        return undefined
      case 'return':
        return new ReturnSignal(stmt.expr ? await evalExprAsync(stmt.expr, env) : undefined)
      case 'throw':
        throw await evalExprAsync(stmt.expr, env)
      case 'break':
        return new BreakSignal()
      case 'continue':
        return new ContinueSignal()
      case 'var':
        for (const d of stmt.decls) {
          bindPattern(env, d.pattern, d.init ? await evalExprAsync(d.init, env) : undefined)
        }
        return undefined
      case 'block': {
        const blockEnv: EnvFrame = { parent: env, vars: new Map() }
        hoistFunctions(stmt.body, blockEnv)
        for (const s of stmt.body) {
          const sig = await evalStmtAsync(s, blockEnv)
          if (sig instanceof ReturnSignal || sig instanceof BreakSignal || sig instanceof ContinueSignal) {
            return sig
          }
        }
        return undefined
      }
      case 'if': {
        const branch = (await evalExprAsync(stmt.test, env)) ? stmt.cons : stmt.alt
        return branch ? await evalStmtAsync(branch, env) : undefined
      }
      case 'while': {
        while (await evalExprAsync(stmt.test, env)) {
          const sig = await evalStmtAsync(stmt.body, env)
          if (sig instanceof ReturnSignal) return sig
          if (sig instanceof BreakSignal) break
        }
        return undefined
      }
      case 'for': {
        const forEnv: EnvFrame = { parent: env, vars: new Map() }
        if (stmt.init) await evalStmtAsync(stmt.init, forEnv)
        while (!stmt.test || (await evalExprAsync(stmt.test, forEnv))) {
          const sig = await evalStmtAsync(stmt.body, forEnv)
          if (sig instanceof ReturnSignal) return sig
          if (sig instanceof BreakSignal) break
          if (stmt.update) await evalExprAsync(stmt.update, forEnv)
        }
        return undefined
      }
      case 'forOf': {
        const iterable = (await evalExprAsync(stmt.iterable, env)) as Iterable<unknown>
        for (const item of iterable) {
          const loopEnv: EnvFrame = { parent: env, vars: new Map() }
          bindPattern(loopEnv, stmt.pattern, item)
          const sig = await evalStmtAsync(stmt.body, loopEnv)
          if (sig instanceof ReturnSignal) return sig
          if (sig instanceof BreakSignal) break
        }
        return undefined
      }
      case 'try': {
        try {
          return await evalStmtAsync(stmt.block, env)
        } catch (err) {
          if (stmt.catchBlock) {
            const cEnv: EnvFrame = { parent: env, vars: new Map() }
            if (stmt.catchParam) cEnv.vars.set(stmt.catchParam, err)
            return await evalStmtAsync(stmt.catchBlock, cEnv)
          }
          throw err
        } finally {
          if (stmt.finallyBlock) await evalStmtAsync(stmt.finallyBlock, env)
        }
      }
    }
  }

  hoistFunctions(ast, rootEnv)
  for (const s of ast) {
    evalStmtSync(s, rootEnv)
  }
  return rootEnv.vars
}
