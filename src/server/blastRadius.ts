import fs from 'node:fs'
import path from 'node:path'
import { resolveSafeWorkspacePath } from './security.ts'

export interface BlastRadiusResult {
  source: 'graphify' | 'static-fallback'
  targetFile: string
  directDependents: string[]
  transitiveDependents: string[]
  affectedFiles: string[]
  severity: 'low' | 'medium' | 'high'
  summary: string
}

const SKIP_DIRS = new Set([
  'node_modules',
  '.git',
  'dist',
  'build',
  'coverage',
  '.next',
  'out',
  '__pycache__',
  'venv'
])

const SCANNABLE_EXTS = new Set(['.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs', '.css'])

function normalizeRelPath(filePath: string): string {
  return filePath.replace(/\\/g, '/').replace(/^\.\//, '').replace(/^\/+/, '')
}

interface GraphifyNode {
  id?: string
  path?: string
  file?: string
  label?: string
}

interface GraphifyEdge {
  source?: string
  target?: string
  from?: string
  to?: string
  type?: string
  relation?: string
}

interface GraphifyPayload {
  nodes?: GraphifyNode[]
  edges?: GraphifyEdge[]
  links?: GraphifyEdge[]
}

function tryLoadGraphify(projectRoot: string, normalizedTarget: string): BlastRadiusResult | null {
  const graphPath = path.join(path.resolve(projectRoot), 'graphify-out', 'graph.json')
  if (!fs.existsSync(graphPath)) return null

  try {
    const raw = fs.readFileSync(graphPath, 'utf-8')
    const parsed = JSON.parse(raw) as GraphifyPayload
    const nodes = Array.isArray(parsed.nodes) ? parsed.nodes : []
    const edges = Array.isArray(parsed.edges)
      ? parsed.edges
      : Array.isArray(parsed.links)
        ? parsed.links
        : []

    if (nodes.length === 0 && edges.length === 0) return null

    const idToPath = new Map<string, string>()
    for (const n of nodes) {
      const fileRef = n.path || n.file || n.id || n.label
      if (!fileRef) continue
      const norm = normalizeRelPath(fileRef)
      if (n.id) idToPath.set(n.id, norm)
      idToPath.set(norm, norm)
    }

    // Reverse adjacency: dependency -> Set of files that import/depend on it
    const reverseDeps = new Map<string, Set<string>>()
    const addDependent = (dependency: string, dependent: string) => {
      if (dependency === dependent) return
      let set = reverseDeps.get(dependency)
      if (!set) {
        set = new Set<string>()
        reverseDeps.set(dependency, set)
      }
      set.add(dependent)
    }

    for (const e of edges) {
      const rawSrc = e.source ?? e.from
      const rawDst = e.target ?? e.to
      if (!rawSrc || !rawDst) continue
      const src = idToPath.get(rawSrc) ?? normalizeRelPath(rawSrc)
      const dst = idToPath.get(rawDst) ?? normalizeRelPath(rawDst)
      const rel = (e.type || e.relation || 'imports').toLowerCase()
      // If relation is "imported_by" or "used_by", src is the dependency and dst depends on it.
      // Otherwise (imports / depends_on / calls / references), src depends on dst.
      if (rel === 'imported_by' || rel === 'used_by' || rel === 'impacts') {
        addDependent(src, dst)
      } else {
        addDependent(dst, src)
      }
    }

    return buildBfsResult('graphify', normalizedTarget, reverseDeps)
  } catch {
    return null
  }
}

function collectWorkspaceFiles(rootDir: string, currentDir: string, out: string[]): void {
  let entries: fs.Dirent[]
  try {
    entries = fs.readdirSync(currentDir, { withFileTypes: true })
  } catch {
    return
  }

  for (const entry of entries) {
    if (entry.isSymbolicLink()) continue
    if (entry.isDirectory()) {
      if (SKIP_DIRS.has(entry.name) || entry.name.startsWith('.')) continue
      collectWorkspaceFiles(rootDir, path.join(currentDir, entry.name), out)
    } else if (entry.isFile()) {
      const ext = path.extname(entry.name).toLowerCase()
      if (!SCANNABLE_EXTS.has(ext)) continue
      const rel = normalizeRelPath(path.relative(rootDir, path.join(currentDir, entry.name)))
      out.push(rel)
    }
  }
}

const IMPORT_PATTERNS = [
  /\b(?:import|export)\s+(?:[^'"]*?\s+from\s+)?['"]([^'"]+)['"]/g,
  /\brequire\s*\(\s*['"]([^'"]+)['"]\s*\)/g,
  /@import\s+(?:url\(\s*)?['"]([^'"]+)['"]\s*\)?/g
]

function resolveImportTarget(
  projectRoot: string,
  fromRel: string,
  specifier: string,
  knownFiles: Set<string>
): string | null {
  if (!specifier.startsWith('.')) return null
  const fromDir = path.dirname(fromRel)
  const rawCandidate = normalizeRelPath(path.posix.normalize(path.posix.join(fromDir === '.' ? '' : fromDir, specifier)))

  const candidates = [
    rawCandidate,
    `${rawCandidate}.ts`,
    `${rawCandidate}.tsx`,
    `${rawCandidate}.js`,
    `${rawCandidate}.jsx`,
    `${rawCandidate}.mjs`,
    `${rawCandidate}.cjs`,
    `${rawCandidate}.css`,
    `${rawCandidate}/index.ts`,
    `${rawCandidate}/index.tsx`,
    `${rawCandidate}/index.js`
  ]

  // Also handle TypeScript ESM imports referencing `.js` for `.ts` source files
  if (rawCandidate.endsWith('.js')) {
    candidates.push(rawCandidate.replace(/\.js$/, '.ts'))
    candidates.push(rawCandidate.replace(/\.js$/, '.tsx'))
  }

  for (const c of candidates) {
    if (knownFiles.has(c)) return c
  }

  // Fallback check on filesystem inside root
  try {
    const abs = resolveSafeWorkspacePath(projectRoot, rawCandidate)
    if (fs.existsSync(abs) && fs.statSync(abs).isFile()) {
      return normalizeRelPath(path.relative(projectRoot, abs))
    }
  } catch {
    return null
  }
  return null
}

function buildStaticReverseGraph(projectRoot: string): Map<string, Set<string>> {
  const normalizedRoot = path.resolve(projectRoot)
  const files: string[] = []
  collectWorkspaceFiles(normalizedRoot, normalizedRoot, files)
  const knownFiles = new Set(files)
  const reverseDeps = new Map<string, Set<string>>()

  for (const relFile of files) {
    let content = ''
    try {
      const abs = resolveSafeWorkspacePath(normalizedRoot, relFile)
      const stat = fs.statSync(abs)
      if (stat.size > 262144) continue
      content = fs.readFileSync(abs, 'utf-8')
    } catch {
      continue
    }

    for (const pattern of IMPORT_PATTERNS) {
      pattern.lastIndex = 0
      let match: RegExpExecArray | null
      while ((match = pattern.exec(content)) !== null) {
        const spec = match[1]
        const resolved = resolveImportTarget(normalizedRoot, relFile, spec, knownFiles)
        if (!resolved || resolved === relFile) continue
        let set = reverseDeps.get(resolved)
        if (!set) {
          set = new Set<string>()
          reverseDeps.set(resolved, set)
        }
        set.add(relFile)
      }
    }
  }

  return reverseDeps
}

function buildBfsResult(
  source: 'graphify' | 'static-fallback',
  targetFile: string,
  reverseDeps: Map<string, Set<string>>
): BlastRadiusResult {
  // Match exact path or suffix match if target lacks leading folder (e.g. "cart.ts" -> "src/cart.ts")
  let canonicalTarget = targetFile
  if (!reverseDeps.has(canonicalTarget)) {
    for (const key of reverseDeps.keys()) {
      if (key.endsWith(`/${targetFile}`) || key === targetFile) {
        canonicalTarget = key
        break
      }
    }
  }

  const directSet = new Set<string>(reverseDeps.get(canonicalTarget) ?? [])
  const visited = new Set<string>([canonicalTarget, ...directSet])
  const queue = [...directSet]
  const transitiveSet = new Set<string>()

  while (queue.length > 0) {
    const current = queue.shift()!
    const parents = reverseDeps.get(current)
    if (!parents) continue
    for (const dep of parents) {
      if (!visited.has(dep)) {
        visited.add(dep)
        transitiveSet.add(dep)
        queue.push(dep)
      }
    }
  }

  const directDependents = [...directSet].sort()
  const transitiveDependents = [...transitiveSet].sort()
  const affectedFiles = [...directDependents, ...transitiveDependents]
  const count = affectedFiles.length
  const severity: BlastRadiusResult['severity'] =
    count >= 3 ? 'high' : count >= 1 ? 'medium' : 'low'

  const summary =
    count === 0
      ? `No downstream dependents found for ${targetFile} (${source}).`
      : `${count} downstream file${count === 1 ? '' : 's'} depend on ${targetFile} (${directDependents.length} direct, ${transitiveDependents.length} transitive · ${source}).`

  return {
    source,
    targetFile: canonicalTarget,
    directDependents,
    transitiveDependents,
    affectedFiles,
    severity,
    summary
  }
}

/**
 * Computes downstream blast radius for an edited file inside projectRoot.
 * Prefers Graphify (`graphify-out/graph.json`) when present, otherwise uses static import analysis.
 */
export function computeBlastRadius(projectRoot: string, editedRelPath: string): BlastRadiusResult {
  // Validate path confinement first
  resolveSafeWorkspacePath(projectRoot, editedRelPath)
  const normalizedTarget = normalizeRelPath(editedRelPath)

  const fromGraphify = tryLoadGraphify(projectRoot, normalizedTarget)
  if (fromGraphify) return fromGraphify

  const reverseDeps = buildStaticReverseGraph(projectRoot)
  return buildBfsResult('static-fallback', normalizedTarget, reverseDeps)
}
