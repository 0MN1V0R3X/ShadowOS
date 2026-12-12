const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const assert = require('node:assert/strict')
const { execFileSync } = require('node:child_process')
const { chromium } = require('playwright-core')
const { startHub } = require('./hub.cjs')

;(async () => {
  const cli = path.join(__dirname, 'bin', 'undoai.cjs')
  const helpOut = execFileSync(process.execPath, [cli, '--help'], { encoding: 'utf8' })
  assert(helpOut.includes('undoai watch') && helpOut.includes('undoai doctor'))

  const doctorOut = execFileSync(process.execPath, [cli, 'doctor'], { encoding: 'utf8' })
  assert(doctorOut.includes('Node.js:') && doctorOut.includes('quickjs-emscripten:'))

  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'undoai-hubtest-'))
  const proj = path.join(tmp, 'proj')
  const storeCopy = path.join(tmp, 'store')
  const storage = path.join(tmp, 'storage')
  fs.mkdirSync(proj)
  fs.writeFileSync(path.join(proj, 'cart.js'), 'export const total = () => 100;')
  fs.cpSync(path.join(__dirname, 'store'), storeCopy, { recursive: true })

  // CLI generate dry-run + --write test
  const genOut = execFileSync(process.execPath, [cli, 'generate', storeCopy, 'After step 3, keep #code value at SAVE100'], { encoding: 'utf8' })
  assert(JSON.parse(genOut).tests.some(t => t.selector === '#code'))
  execFileSync(process.execPath, [cli, 'generate', storeCopy, 'After step 3, keep #code value at SAVE100', '--write'], { encoding: 'utf8' })
  assert(fs.existsSync(path.join(storeCopy, '.undoai-intent.json.bak')))

  // CLI propose test (run from proj)
  const repl = path.join(tmp, 'replacement.js')
  const propOut = path.join(tmp, 'proposal.json')
  fs.writeFileSync(repl, 'export const total = () => 0;')
  execFileSync(process.execPath, [cli, 'propose', 'TestAgent', 'cart.js', repl, propOut], { cwd: proj, encoding: 'utf8' })
  assert.equal(JSON.parse(fs.readFileSync(propOut, 'utf8')).agent, 'TestAgent')

  const hub = await startHub({ storage })
  const u = new URL(hub.url)
  const api = async (route, method = 'GET', body) => {
    const headers = { Authorization: 'Bearer ' + hub.token, Origin: u.origin }
    if (body !== undefined) headers['Content-Type'] = 'application/json'
    const r = await fetch(u.origin + route, { method, headers, body: body !== undefined ? JSON.stringify(body) : undefined })
    return { status: r.status, data: await r.json().catch(() => ({})) }
  }

  let browser
  try {
    // Unauthenticated and missing-Origin API checks rejected
    assert.equal((await fetch(u.origin + '/api/hub-state')).status, 403)
    assert.equal((await fetch(u.origin + '/watch/state')).status, 403)
    assert.equal((await fetch(u.origin + '/api/mode/watch', { method: 'POST', headers: { Authorization: 'Bearer ' + hub.token }, body: '{}' })).status, 403)

    // Watch project via API
    const w = await api('/api/mode/watch', 'POST', { folder: proj, label: 'Hub test watch' })
    assert.equal(w.status, 200)
    assert.equal(w.data.mode, 'watch')
    const st = await api('/watch/state')
    assert.equal(st.status, 200)
    assert.equal(st.data.count, 1)

    // Switch to App Demo & verify previous temp cleanup on switch to Shadow Demo
    const appRes = await api('/api/mode/demo', 'POST', { kind: 'app' })
    assert.equal(appRes.status, 200)
    const appTemp = path.dirname(appRes.data.root)
    assert(fs.existsSync(appTemp))

    const shadowRes = await api('/api/mode/demo', 'POST', { kind: 'shadow' })
    assert.equal(shadowRes.status, 200)
    const shadowTemp = path.dirname(shadowRes.data.root)
    assert(!fs.existsSync(appTemp), 'Previous demo temp folder should be cleaned up on switch')
    assert(fs.existsSync(shadowTemp))

    // Check Generator API preview + conflict handling
    const genOk = await api('/api/generate', 'POST', { folder: storeCopy, instructions: 'After step 3, keep #code value at SAVE100', write: false })
    assert.equal(genOk.status, 200)
    const genBad = await api('/api/generate', 'POST', { folder: storeCopy, instructions: 'After step 8, keep #paid text at ⦻999', write: false })
    assert.equal(genBad.status, 400)

    // Playwright live browser verification of Hub UI
    browser = await chromium.launch({ channel: process.env.UNDOAI_BROWSER || 'chrome', headless: true })
    const p = await browser.newPage({ viewport: { width: 1360, height: 920 } })
    const errors = []
    p.on('pageerror', e => errors.push(e.message))
    p.on('console', m => { if (m.type() === 'error') errors.push(m.text()) })

    await p.goto(hub.url)
    await p.getByRole('button',{name:/Continue with/}).waitFor()
    await p.locator('#toolsMenu summary').click()
    await p.locator('[data-tab="demo-app"]').click()
    await p.waitForFunction(() => !document.querySelector('#watchFrame').hidden)
    const watchFrame = p.frameLocator('#watchFrame')
    await watchFrame.locator('#runShadow').click()
    await watchFrame.locator('.screens img').first().waitFor({ timeout: 16000 })
    assert((await watchFrame.locator('#verdict').innerText()).includes('6/9'))

    await p.locator('[data-tab="judge"]').click()
    await p.waitForFunction(() => !document.querySelector('#judgeFrame').hidden)
    const judgeFrame = p.frameLocator('#judgeFrame')
    await judgeFrame.locator('#next').waitFor()
    await p.waitForFunction(() => {
      const f = document.querySelector('#judgeFrame')?.contentDocument
      return f?.querySelector('#next')?.textContent?.includes('Try the fix')
    }, { timeout: 20000 })
    assert.equal(await judgeFrame.locator('#original').innerText(), '⦻750')
    assert.equal(await judgeFrame.locator('#price').innerText(), '⦻0')

    await p.locator('[data-tab="generate"]').click()
    await p.locator('#genUseStoreBtn').click()
    await p.locator('#genInput').fill('After step 3, keep #code value at SAVE100')
    await p.locator('#genPreviewBtn').click()
    await p.waitForFunction(() => !document.querySelector('#genOut').hidden)
    assert((await p.locator('#genOut').innerText()).includes('#code'))

    assert.deepEqual(errors, [])
    console.log('PASS unified CLI, Hub API, cleanup lifecycle, and All-in-One Hub UI')
  } finally {
    if (browser) await browser.close()
    await hub.close()
    fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 3 })
  }
})().catch(err => {
  console.error(err)
  process.exitCode = 1
})
