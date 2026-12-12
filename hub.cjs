const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const http = require('node:http')
const crypto = require('node:crypto')
const startWatcher = require('./undoai.cjs')
const createJudge = require('./judge.cjs')
const appDemo = require('./app-demo.cjs')
const shadowDemo = require('./shadow-demo.cjs')
const aiDemo = require('./demo.cjs')
const generateChecks = require('./intent-generate.cjs')
const launcher = require('./launcher.cjs')

function loadEnvIfPresent() {
  const envPath = path.join(__dirname, '.env')
  if (fs.existsSync(envPath) && typeof process.loadEnvFile === 'function') {
    try { process.loadEnvFile(envPath) } catch {}
  }
}

function readJson(file, fallback) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')) } catch { return fallback }
}

function writeJsonAtomic(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 })
  const tmp = file + '.' + crypto.randomUUID()
  fs.writeFileSync(tmp, JSON.stringify(value, null, 2), { mode: 0o600 })
  fs.renameSync(tmp, file)
}

function isManagedTempDir(dir) {
  if (!dir) return false
  const resolved = path.resolve(dir)
  if (path.dirname(resolved) !== path.resolve(os.tmpdir())) return false
  return /^undoai-(store|shadow|review)-/.test(path.basename(resolved))
}

async function getDoctorReport() {
  const browser = launcher.findBrowser()
  const model = process.env.UNDOAI_MODEL || 'granite4.2:8b'
  let ollama = { reachable: false, model, modelReady: false }
  try {
    const r = await fetch('http://127.0.0.1:11434/api/tags', { redirect: 'error', signal: AbortSignal.timeout(1500) })
    if (r.ok) {
      const models = (await r.json()).models || []
      const local = models.find(m => m.name === model && m.size && !m.remote_model && !m.remote_host)
      ollama = { reachable: true, model, modelReady: Boolean(local), installed: models.filter(m => m.size && !m.remote_model).map(m => m.name).slice(0, 8) }
    }
  } catch {}
  let playwrightReady = false
  let quickjsReady = false
  try { require.resolve('playwright-core'); playwrightReady = true } catch {}
  try { require.resolve('quickjs-emscripten'); quickjsReady = true } catch {}
  return {
    node: process.version,
    nodeOk: Number(process.versions.node.split('.')[0]) >= 24,
    browser,
    ollama,
    geminiFallback: require("./ai-provider.cjs").enabled(),
    playwrightReady,
    quickjsReady,
    hosted: Boolean(process.env.FEATHERLESS_API_KEY && process.env.FEATHERLESS_MODEL)
  }
}

async function startHub(options = {}) {
  loadEnvIfPresent()
  const storage = options.storage || launcher.defaultStorage()
  fs.mkdirSync(storage, { recursive: true, mode: 0o700 })
  const recentFile = path.join(storage, 'recent.json')
  const token = options.token || crypto.randomBytes(32).toString('hex')
  const hubHtml = fs.readFileSync(path.join(__dirname, 'hub.html'), 'utf8')
    .replace('<!--CHECK_HOME-->',()=>fs.readFileSync(path.join(__dirname,'check-home.html'),'utf8'))
    .replace('/*CHECK_SCRIPT*/',()=>fs.readFileSync(path.join(__dirname,'check-home.js'),'utf8'))
  const checks = require('./project-check.cjs')(rememberRecent)
  const simHtml = fs.readFileSync(path.join(__dirname, 'UndoAI-Demo.html'), 'utf8')

  let host = ''
  let active = null // { mode, root, label, app, tempDir }
  let closed = false
  const judge = createJudge({ embedded: true })

  function getRecent() {
    const list = readJson(recentFile, [])
    return Array.isArray(list) ? list.filter(x => x && typeof x.path === 'string' && fs.existsSync(x.path)) : []
  }

  function rememberRecent(folder, label) {
    const real = fs.realpathSync(folder)
    const next = [{ path: real, label: label || path.basename(real), stamp: new Date().toISOString() }, ...getRecent().filter(x => x.path !== real)].slice(0, 8)
    writeJsonAtomic(recentFile, next)
    return next
  }

  async function clearActive() {
    if (!active) return
    const prev = active
    active = null
    try { prev.app?.close?.() } catch {}
    if (prev.tempDir && isManagedTempDir(prev.tempDir)) {
      fs.rmSync(prev.tempDir, { recursive: true, force: true, maxRetries: 3 })
    }
  }

  async function activateWatch(folder, label) {
    const resolved = path.resolve(folder)
    const app = await startWatcher(resolved, storage, label || 'Project watch', { listen: false, host, token, embedded: true })
    await clearActive()
    const realRoot = fs.realpathSync(resolved)
    rememberRecent(realRoot, label || path.basename(realRoot))
    active = { mode: 'watch', root: realRoot, label: label || 'Project watch', app, tempDir: null }
    return { mode: active.mode, root: active.root, label: active.label }
  }

  async function activateDemo(kind) {
    const startOptions = { listen: false, host, token, embedded: true }
    let created
    if (kind === 'app') {
      const d = await appDemo(undefined, startOptions)
      created = { mode: 'demo-app', root: d.root, label: 'Storefront · Application', app: d.app, tempDir: path.dirname(d.root) }
    } else if (kind === 'shadow') {
      const d = await shadowDemo(startOptions)
      created = { mode: 'demo-shadow', root: d.root, label: 'ShadowOS · Function', app: d.app, tempDir: path.dirname(d.root) }
    } else if (kind === 'ai') {
      const d = await aiDemo(startOptions)
      created = { mode: 'demo-ai', root: d.root, label: 'Checkout · AI Review', app: d.app, tempDir: path.dirname(d.root) }
    } else {
      throw Error('Unknown demo mode: ' + kind)
    }
    await clearActive()
    active = created
    return { mode: active.mode, root: active.root, label: active.label }
  }

  async function readBody(req, limit = 131072) {
    let raw = ''
    req.setEncoding('utf8')
    for await (const chunk of req) {
      raw += chunk
      if (raw.length > limit) throw Error('Request too large')
    }
    return raw ? JSON.parse(raw) : {}
  }

  function sendJson(res, status, data) {
    res.writeHead(status, { 'Content-Type': 'application/json' })
    res.end(JSON.stringify(data))
  }

  const server = http.createServer(async (req, res) => {
    res.setHeader('Cache-Control', 'no-store')
    res.setHeader('X-Content-Type-Options', 'nosniff')
    res.setHeader('Referrer-Policy', 'no-referrer')

    if (req.headers.host !== host) return sendJson(res, 403, {})
    const reqPath = req.url.split('?')[0]

    if (reqPath === '/' && req.method === 'GET') {
      res.setHeader('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; connect-src 'self'; frame-src 'self'; img-src data:; frame-ancestors 'none'; base-uri 'none'")
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' })
      return res.end(hubHtml)
    }

    if (reqPath === '/sim' && req.method === 'GET') {
      res.setHeader('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; connect-src 'self'; img-src data:; frame-ancestors 'self'; base-uri 'none'")
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' })
      return res.end(simHtml)
    }

    if ((reqPath === '/judge' || reqPath === '/watch') && req.method === 'GET') {
      res.writeHead(302, { Location: reqPath + '/' })
      return res.end()
    }

    if (reqPath.startsWith('/judge/')) {
      req.url = req.url.replace(/^\/judge(?=\/|\?|$)/, '') || '/'
      return judge.handler(req, res)
    }

    if (reqPath.startsWith('/watch/')) {
      if (!active?.app?.handler) {
        if (reqPath === '/watch/' && req.method === 'GET') {
          res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' })
          return res.end('<!doctype html><meta charset=utf-8><body style="margin:0;background:#090d12;color:#9ba9bb;font:15px Segoe UI,sans-serif;display:grid;place-items:center;height:100vh">Select or open a project folder to begin watching.</body>')
        }
        if (req.headers.authorization !== 'Bearer ' + token) return sendJson(res, 403, {})
        return sendJson(res, 409, { error: 'No active workspace selected.' })
      }
      req.url = req.url.replace(/^\/watch(?=\/|\?|$)/, '') || '/'
      return active.app.handler(req, res)
    }

    if (req.headers.authorization !== 'Bearer ' + token) return sendJson(res, 403, {})
    if (req.method === 'POST' && req.headers.origin !== 'http://' + host) return sendJson(res, 403, {})

    try {
      if (reqPath.startsWith('/api/check/') && req.method === 'POST') return sendJson(res,200,await checks.action(reqPath.slice(11),await readBody(req)))
      if (reqPath === '/api/hub-state' && req.method === 'GET') {
        return sendJson(res, 200, {
          initialTab: options.initialTab || 'home',
          mode: active?.mode || 'none',
          root: active?.root || null,
          label: active?.label || null,
          recent: getRecent(),
          storage,
          sampleStore: path.join(__dirname, 'store'),
          doctor: await getDoctorReport()
        })
      }
      if (reqPath === '/api/doctor' && req.method === 'GET') {
        return sendJson(res, 200, await getDoctorReport())
      }
      if (reqPath === '/api/pick-folder' && req.method === 'POST') {
        const folder = await launcher.pickFolder()
        return sendJson(res, 200, { folder })
      }
      if (reqPath === '/api/mode/watch' && req.method === 'POST') {
        const body = await readBody(req)
        if (!body.folder || typeof body.folder !== 'string') throw Error('Select a project folder.')
        return sendJson(res, 200, await activateWatch(body.folder, body.label))
      }
      if (reqPath === '/api/mode/demo' && req.method === 'POST') {
        const body = await readBody(req)
        return sendJson(res, 200, await activateDemo(body.kind))
      }
      if (reqPath === '/api/generate' && req.method === 'POST') {
        const body = await readBody(req)
        const target = path.resolve(body.folder || active?.root || '')
        if (!target || !fs.existsSync(path.join(target, '.undoai-intent.json'))) {
          throw Error('Choose a project containing .undoai-intent.json first.')
        }
        const current = JSON.parse(fs.readFileSync(path.join(target, '.undoai-intent.json'), 'utf8'))
        const spec = await generateChecks(target, body.instructions || '')
        const added = spec.tests.slice((current.tests || []).length)
        let written = false
        if (body.write && added.length) {
          const contractPath = path.join(target, '.undoai-intent.json')
          const bakPath = contractPath + '.bak'
          if (!fs.existsSync(bakPath)) fs.copyFileSync(contractPath, bakPath)
          const tmp = contractPath + '.' + crypto.randomUUID()
          fs.writeFileSync(tmp, JSON.stringify(spec, null, 2))
          fs.renameSync(tmp, contractPath)
          written = true
          if (active?.mode === 'watch' && fs.realpathSync(target) === active.root) {
            await activateWatch(active.root, active.label)
          }
        }
        return sendJson(res, 200, { spec, added, written })
      }
      if (reqPath === '/api/shutdown' && req.method === 'POST') {
        sendJson(res, 200, { ok: true })
        setImmediate(() => close())
        return
      }
      sendJson(res, 404, {})
    } catch (err) {
      sendJson(res, 400, { error: err.message })
    }
  })

  async function close() {
    if (closed) return
    closed = true
    await checks.close()
    await clearActive()
    await judge.disposeAll()
    await new Promise(resolve => server.close(resolve))
    if (options.onClose) options.onClose()
  }

  await new Promise(resolve => server.listen(Number(options.port || 0), '127.0.0.1', () => {
    host = '127.0.0.1:' + server.address().port
    judge.setOrigin('http://' + host)
    resolve()
  }))

  if (options.initialWatch) {
    await activateWatch(options.initialWatch.folder, options.initialWatch.label)
  } else if (options.initialDemo) {
    await activateDemo(options.initialDemo)
  }

  return {
    url: 'http://' + host + '/#' + token,
    host,
    token,
    server,
    close,
    activateWatch,
    activateDemo
  }
}

module.exports = { startHub, getDoctorReport, loadEnvIfPresent }
