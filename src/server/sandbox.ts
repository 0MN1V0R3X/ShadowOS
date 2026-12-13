import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { computeBlastRadius, type BlastRadiusResult } from './blastRadius.ts'
import { resolveSafeWorkspacePath } from './security.ts'

export interface SandboxSnapshot {
  id: number
  file: string
  kind: 'Created' | 'Modified' | 'Restore' | 'Proposal'
  stamp: string
  run: string
  status?: 'Pending' | 'Approved' | 'Rejected'
  agent?: string
  old: string | null
  body: string | null
  blastRadius: BlastRadiusResult
}

export interface SandboxStatePayload {
  sandboxMode: boolean
  workspaceId: string
  projectLabel: string
  dbEngine: 'node:sqlite'
  files: Record<string, string>
  snapshots: SandboxSnapshot[]
}

const INITIAL_FILES: Record<string, string> = {
  'src/cart.ts': `export interface CartItem {
  name: string
  price: number
}

export function calculateCheckoutTotal(items: CartItem[], coupon: string): {
  subtotal: number
  discount: number
  total: number
} {
  const subtotal = items.reduce((sum, item) => sum + item.price, 0)
  const discount = coupon === 'SAVE100' ? 100 : 0
  return {
    subtotal,
    discount,
    total: Math.max(0, subtotal - discount)
  }
}
`,
  'src/checkout.ts': `import { calculateCheckoutTotal, type CartItem } from './cart.ts'

export function buildOrderSummary(items: CartItem[], coupon: string) {
  const quote = calculateCheckoutTotal(items, coupon)
  return {
    payable: quote.total,
    saved: quote.discount,
    currency: 'INR'
  }
}
`,
  'src/receipt.ts': `import { calculateCheckoutTotal, type CartItem } from './cart.ts'

export function formatReceipt(items: CartItem[], coupon: string): string {
  const quote = calculateCheckoutTotal(items, coupon)
  return \`Receipt Total: ₹\${quote.total} (Saved ₹\${quote.discount})\`
}
`,
  'src/theme.css': `.checkout-pay-btn {
  background: #434459;
  color: #F8FAFC;
  border-radius: 8px;
  padding: 10px 16px;
}
`,
  'src/app.ts': `import { buildOrderSummary } from './checkout.ts'
import { formatReceipt } from './receipt.ts'
import './theme.css'

export function runCheckout() {
  const items = [
    { name: 'Field Notebook', price: 500 },
    { name: 'Archival Pen', price: 350 }
  ]
  return {
    summary: buildOrderSummary(items, 'SAVE100'),
    receipt: formatReceipt(items, 'SAVE100')
  }
}
`
}

const TEAL_THEME_CSS = `.checkout-pay-btn {
  background: #14B8A6;
  color: #0B1120;
  border-radius: 8px;
  padding: 10px 16px;
}
`

const BROKEN_CART_TS = `export interface CartItem {
  name: string
  price: number
}

export function calculateCheckoutTotal(items: CartItem[], coupon: string): {
  subtotal: number
  discount: number
  total: number
} {
  const subtotal = items.reduce((sum, item) => sum + item.price, 0)
  const discount = coupon === 'SAVE100' ? 100 : 0
  return {
    subtotal,
    discount,
    total: 0 // Agent regression: return 0 collapses checkout total
  }
}
`

interface SnapshotRow {
  id: number
  file: string
  kind: 'Created' | 'Modified' | 'Restore' | 'Proposal'
  stamp: string
  run: string
  status: 'Pending' | 'Approved' | 'Rejected' | null
  agent: string | null
  old_content: string | null
  new_content: string | null
}

function atomicWriteFile(absPath: string, content: string): void {
  fs.mkdirSync(path.dirname(absPath), { recursive: true })
  const tmpPath = `${absPath}.${crypto.randomBytes(6).toString('hex')}.tmp`
  fs.writeFileSync(tmpPath, content, 'utf-8')
  fs.renameSync(tmpPath, absPath)
}

export class SandboxWorkspace {
  public readonly workspaceId: string
  public readonly workspaceDir: string
  public readonly dbDir: string
  public readonly dbPath: string
  public projectLabel: string
  private db: DatabaseSync

  constructor(options?: { workspaceDir?: string; dbPath?: string }) {
    this.workspaceId = crypto.randomBytes(6).toString('hex')
    this.projectLabel = 'Fieldnotes Sandbox (Built-in)'
    this.workspaceDir =
      options?.workspaceDir ?? fs.mkdtempSync(path.join(os.tmpdir(), 'undoai-sandbox-work-'))
    this.dbDir = options?.dbPath
      ? path.dirname(options.dbPath)
      : fs.mkdtempSync(path.join(os.tmpdir(), 'undoai-sandbox-db-'))
    this.dbPath = options?.dbPath ?? path.join(this.dbDir, 'history.sqlite')
    this.db = new DatabaseSync(this.dbPath)
    this.initSchema()

    const countRow = this.db.prepare('SELECT COUNT(*) AS cnt FROM snapshots').get() as { cnt: number }
    if (countRow.cnt === 0) {
      this.seedBaseline()
    }
  }

  private initSchema(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS snapshots (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        file TEXT NOT NULL,
        kind TEXT NOT NULL,
        stamp TEXT NOT NULL,
        run TEXT NOT NULL,
        status TEXT,
        agent TEXT,
        old_content TEXT,
        new_content TEXT,
        created_at INTEGER NOT NULL
      );
    `)
  }

  private insertSnapshot(entry: {
    file: string
    kind: 'Created' | 'Modified' | 'Restore' | 'Proposal'
    stamp: string
    run: string
    status?: 'Pending' | 'Approved' | 'Rejected' | null
    agent?: string | null
    oldContent: string | null
    newContent: string | null
  }): number {
    resolveSafeWorkspacePath(this.workspaceDir, entry.file)
    const stmt = this.db.prepare(`
      INSERT INTO snapshots (file, kind, stamp, run, status, agent, old_content, new_content, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `)
    const res = stmt.run(
      entry.file,
      entry.kind,
      entry.stamp,
      entry.run,
      entry.status ?? null,
      entry.agent ?? null,
      entry.oldContent,
      entry.newContent,
      Date.now()
    )
    return Number(res.lastInsertRowid)
  }

  private seedBaseline(): void {
    for (const [relPath, content] of Object.entries(INITIAL_FILES)) {
      const abs = resolveSafeWorkspacePath(this.workspaceDir, relPath)
      atomicWriteFile(abs, content)
    }

    this.insertSnapshot({
      file: 'src/cart.ts',
      kind: 'Created',
      stamp: 'Baseline',
      run: 'Sandbox seed',
      oldContent: null,
      newContent: INITIAL_FILES['src/cart.ts']
    })
    this.insertSnapshot({
      file: 'src/theme.css',
      kind: 'Created',
      stamp: 'Baseline',
      run: 'Sandbox seed',
      oldContent: null,
      newContent: INITIAL_FILES['src/theme.css']
    })
  }

  public readWorkspaceFile(relPath: string): string | null {
    const abs = resolveSafeWorkspacePath(this.workspaceDir, relPath)
    if (!fs.existsSync(abs)) return null
    return fs.readFileSync(abs, 'utf-8')
  }

  public writeWorkspaceFile(relPath: string, content: string): void {
    const abs = resolveSafeWorkspacePath(this.workspaceDir, relPath)
    atomicWriteFile(abs, content)
  }

  private collectDiskFiles(currentDir: string, out: Record<string, string>): void {
    let entries: fs.Dirent[]
    try {
      entries = fs.readdirSync(currentDir, { withFileTypes: true })
    } catch {
      return
    }
    for (const entry of entries) {
      if (entry.isSymbolicLink()) continue
      const full = path.join(currentDir, entry.name)
      if (entry.isDirectory()) {
        if (entry.name === 'graphify-out' || entry.name.startsWith('.')) continue
        this.collectDiskFiles(full, out)
      } else if (entry.isFile()) {
        const rel = path.relative(this.workspaceDir, full).replace(/\\/g, '/')
        if (rel.endsWith('.tmp')) continue
        try {
          out[rel] = fs.readFileSync(full, 'utf-8')
        } catch {
          // ignore unreadable temp file
        }
      }
    }
  }

  public listFiles(): Record<string, string> {
    const result: Record<string, string> = {}
    this.collectDiskFiles(this.workspaceDir, result)
    return Object.fromEntries(Object.entries(result).sort(([a], [b]) => a.localeCompare(b)))
  }

  public getSnapshots(): SandboxSnapshot[] {
    const rows = this.db
      .prepare(
        'SELECT id, file, kind, stamp, run, status, agent, old_content, new_content FROM snapshots ORDER BY id ASC'
      )
      .all() as unknown as SnapshotRow[]

    return rows.map((row) => ({
      id: row.id,
      file: row.file,
      kind: row.kind,
      stamp: row.stamp,
      run: row.run,
      ...(row.status ? { status: row.status } : {}),
      ...(row.agent ? { agent: row.agent } : {}),
      old: row.old_content,
      body: row.new_content,
      blastRadius: computeBlastRadius(this.workspaceDir, row.file)
    }))
  }

  public getState(): SandboxStatePayload {
    return {
      sandboxMode: true,
      workspaceId: this.workspaceId,
      projectLabel: this.projectLabel,
      dbEngine: 'node:sqlite',
      files: this.listFiles(),
      snapshots: this.getSnapshots()
    }
  }

  private clearWorkspaceDir(): void {
    if (!fs.existsSync(this.workspaceDir)) {
      fs.mkdirSync(this.workspaceDir, { recursive: true })
      return
    }
    for (const entry of fs.readdirSync(this.workspaceDir)) {
      fs.rmSync(path.join(this.workspaceDir, entry), { recursive: true, force: true })
    }
  }

  public loadExternalWorkspace(label: string, files: Record<string, string>): SandboxStatePayload {
    const entries = Object.entries(files)
    if (entries.length === 0) {
      throw Object.assign(new Error('No files provided for workspace import.'), { statusCode: 400 })
    }

    // Validate all paths before mutating disk
    for (const [relPath] of entries) {
      resolveSafeWorkspacePath(this.workspaceDir, relPath)
    }

    this.clearWorkspaceDir()
    this.db.prepare('DELETE FROM snapshots').run()
    this.db.prepare("DELETE FROM sqlite_sequence WHERE name = 'snapshots'").run()
    this.projectLabel = label

    for (const [relPath, content] of entries) {
      this.writeWorkspaceFile(relPath, content)
    }

    // Rank imported source files by blast radius so the highest-impact files appear prominently in the timeline
    const sourcePaths = entries
      .map(([rel]) => rel)
      .filter((rel) => rel !== 'graphify-out/graph.json')

    const ranked = sourcePaths
      .map((rel) => ({
        rel,
        impact: computeBlastRadius(this.workspaceDir, rel).affectedFiles.length
      }))
      .sort((a, b) => b.impact - a.impact || a.rel.localeCompare(b.rel))

    // Seed baseline snapshots (up to 10 files so timeline stays crisp, highest-impact last so it is selected first)
    const seeded = ranked.slice(0, 10).reverse()
    for (const item of seeded) {
      this.insertSnapshot({
        file: item.rel,
        kind: 'Created',
        stamp: 'Imported',
        run: `GitHub import · ${label}`,
        oldContent: null,
        newContent: files[item.rel]
      })
    }

    return this.getState()
  }

  public recordCustomEdit(
    relPath: string,
    afterContent: string,
    options?: { beforeContent?: string | null; runLabel?: string }
  ): { snapshotId: number; state: SandboxStatePayload } {
    const cleaned = relPath.replace(/\\/g, '/').replace(/^\/+/, '').trim()
    resolveSafeWorkspacePath(this.workspaceDir, cleaned)

    const existingDisk = this.readWorkspaceFile(cleaned)
    let baseline = existingDisk

    if (baseline === null && typeof options?.beforeContent === 'string' && options.beforeContent.length > 0) {
      // Seed baseline first so the user's custom file can be restored cleanly
      this.writeWorkspaceFile(cleaned, options.beforeContent)
      this.insertSnapshot({
        file: cleaned,
        kind: 'Created',
        stamp: 'Baseline',
        run: 'Custom file baseline',
        oldContent: null,
        newContent: options.beforeContent
      })
      baseline = options.beforeContent
    } else if (
      typeof options?.beforeContent === 'string' &&
      options.beforeContent.length > 0 &&
      existingDisk !== null &&
      options.beforeContent !== existingDisk
    ) {
      baseline = options.beforeContent
    }

    this.writeWorkspaceFile(cleaned, afterContent)
    const snapshotId = this.insertSnapshot({
      file: cleaned,
      kind: baseline === null ? 'Created' : 'Modified',
      stamp: 'Just now',
      run: options?.runLabel?.trim() || 'Custom code evaluation',
      oldContent: baseline,
      newContent: afterContent
    })

    return {
      snapshotId,
      state: this.getState()
    }
  }

  public simulateAgentMistake(): { state: SandboxStatePayload; createdIds: number[] } {
    const prevCss = this.readWorkspaceFile('src/theme.css') ?? INITIAL_FILES['src/theme.css']
    const prevCart = this.readWorkspaceFile('src/cart.ts') ?? INITIAL_FILES['src/cart.ts']

    this.writeWorkspaceFile('src/theme.css', TEAL_THEME_CSS)
    const cssId = this.insertSnapshot({
      file: 'src/theme.css',
      kind: 'Modified',
      stamp: 'Just now',
      run: 'Styling Agent · Teal CTA',
      oldContent: prevCss,
      newContent: TEAL_THEME_CSS
    })

    this.writeWorkspaceFile('src/cart.ts', BROKEN_CART_TS)
    const cartId = this.insertSnapshot({
      file: 'src/cart.ts',
      kind: 'Modified',
      stamp: 'Just now',
      run: 'Refactor Agent · Checkout regression',
      oldContent: prevCart,
      newContent: BROKEN_CART_TS
    })

    const proposalId = this.insertSnapshot({
      file: 'src/cart.ts',
      kind: 'Proposal',
      stamp: 'Pending',
      run: 'Agent Proposal · Checkout refactor',
      status: 'Pending',
      agent: 'CheckoutRefactorBot',
      oldContent: prevCart,
      newContent: BROKEN_CART_TS
    })

    return {
      state: this.getState(),
      createdIds: [cssId, cartId, proposalId]
    }
  }

  public restoreSnapshot(id: number, options?: { simulateDiskConflict?: boolean }): {
    restoredId: number
    file: string
    state: SandboxStatePayload
  } {
    const row = this.db
      .prepare(
        'SELECT id, file, kind, stamp, run, status, agent, old_content, new_content FROM snapshots WHERE id = ?'
      )
      .get(id) as unknown as SnapshotRow | undefined

    if (!row) {
      throw Object.assign(new Error(`Snapshot #${id} not found.`), { statusCode: 404 })
    }
    if (row.kind === 'Proposal' || row.kind === 'Restore') {
      throw Object.assign(new Error(`Snapshot #${id} (${row.kind}) cannot be restored directly.`), { statusCode: 400 })
    }
    if (row.old_content === null) {
      throw Object.assign(new Error(`Snapshot #${id} has no prior baseline to restore.`), { statusCode: 400 })
    }

    const currentDisk = this.readWorkspaceFile(row.file)
    if (options?.simulateDiskConflict || currentDisk !== row.new_content) {
      throw Object.assign(
        new Error('Conflict: disk contents changed since this snapshot was captured. Restore blocked safely.'),
        { statusCode: 409 }
      )
    }

    // Atomic temp-file write + rename
    this.writeWorkspaceFile(row.file, row.old_content)

    const restoredId = this.insertSnapshot({
      file: row.file,
      kind: 'Restore',
      stamp: 'Just now',
      run: `Selective restore of #${row.id}`,
      oldContent: currentDisk,
      newContent: row.old_content
    })

    return {
      restoredId,
      file: row.file,
      state: this.getState()
    }
  }

  public resolveProposal(
    id: number,
    action: 'approve' | 'reject',
    options?: { gatePassed?: boolean }
  ): SandboxStatePayload {
    const row = this.db
      .prepare(
        'SELECT id, file, kind, stamp, run, status, agent, old_content, new_content FROM snapshots WHERE id = ?'
      )
      .get(id) as unknown as SnapshotRow | undefined

    if (!row || row.kind !== 'Proposal') {
      throw Object.assign(new Error(`Proposal #${id} not found.`), { statusCode: 404 })
    }
    if (row.status !== 'Pending') {
      throw Object.assign(new Error(`Proposal #${id} is already ${row.status}.`), { statusCode: 409 })
    }

    if (action === 'approve') {
      if (options?.gatePassed === false) {
        throw Object.assign(new Error('IntentGuard blocked approval until all checks pass.'), { statusCode: 409 })
      }
      const currentDisk = this.readWorkspaceFile(row.file)
      if (currentDisk !== row.old_content) {
        throw Object.assign(
          new Error('Stale proposal rejected: file on disk diverged from proposal baseline.'),
          { statusCode: 409 }
        )
      }
      if (row.new_content !== null) {
        this.writeWorkspaceFile(row.file, row.new_content)
      }
    }

    const nextStatus = action === 'approve' ? 'Approved' : 'Rejected'
    this.db.prepare('UPDATE snapshots SET status = ? WHERE id = ?').run(nextStatus, id)
    return this.getState()
  }

  public reset(): SandboxStatePayload {
    this.clearWorkspaceDir()
    this.projectLabel = 'Fieldnotes Sandbox (Built-in)'
    this.db.prepare('DELETE FROM snapshots').run()
    this.db.prepare("DELETE FROM sqlite_sequence WHERE name = 'snapshots'").run()
    this.seedBaseline()
    return this.getState()
  }

  public close(): void {
    this.db.close()
  }

  public dispose(): void {
    try {
      this.db.close()
    } catch {
      // ignore close errors during teardown
    }
    fs.rmSync(this.workspaceDir, { recursive: true, force: true })
    fs.rmSync(this.dbDir, { recursive: true, force: true })
  }
}
