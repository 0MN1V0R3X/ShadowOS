const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { spawn, execFile } = require('node:child_process')

function defaultStorage() {
  return path.join(process.env.LOCALAPPDATA || os.homedir(), '.undoai')
}

function browserCandidates(preferred) {
  const pref = (preferred || process.env.UNDOAI_BROWSER || '').toLowerCase()
  const chrome = process.platform === 'win32'
    ? [
        process.env.PROGRAMFILES && path.join(process.env.PROGRAMFILES, 'Google', 'Chrome', 'Application', 'chrome.exe'),
        process.env['PROGRAMFILES(X86)'] && path.join(process.env['PROGRAMFILES(X86)'], 'Google', 'Chrome', 'Application', 'chrome.exe'),
        process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, 'Google', 'Chrome', 'Application', 'chrome.exe')
      ]
    : process.platform === 'darwin'
      ? ['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome']
      : ['/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser']
  const edge = process.platform === 'win32'
    ? [
        process.env['PROGRAMFILES(X86)'] && path.join(process.env['PROGRAMFILES(X86)'], 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
        process.env.PROGRAMFILES && path.join(process.env.PROGRAMFILES, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
        process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, 'Microsoft', 'Edge', 'Application', 'msedge.exe')
      ]
    : process.platform === 'darwin'
      ? ['/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge']
      : ['/usr/bin/microsoft-edge']
  const list = pref === 'msedge' || pref === 'edge'
    ? [...edge.map(p => ['msedge', p]), ...chrome.map(p => ['chrome', p])]
    : [...chrome.map(p => ['chrome', p]), ...edge.map(p => ['msedge', p])]
  return list.filter(([, p]) => p && fs.existsSync(p))
}

function findBrowser(preferred) {
  const match = browserCandidates(preferred)[0]
  return match ? { kind: match[0], path: match[1] } : null
}

function openDefaultBrowser(url) {
  if (process.platform === 'win32') {
    spawn('explorer.exe', [url], { windowsHide: true, detached: true, stdio: 'ignore' }).unref()
    return true
  }
  const cmd = process.platform === 'darwin' ? 'open' : 'xdg-open'
  spawn(cmd, [url], { detached: true, stdio: 'ignore' }).unref()
  return true
}

function openAppWindow(url, options = {}) {
  const mode = options.mode || 'app'
  if (mode === 'none') return { opened: false, mode: 'none', close() {} }
  if (mode === 'browser') {
    openDefaultBrowser(url)
    return { opened: true, mode: 'browser', close() {} }
  }
  const browser = findBrowser(options.browser)
  if (!browser) {
    openDefaultBrowser(url)
    return { opened: true, mode: 'browser', fallback: true, close() {} }
  }
  const storage = options.storage || defaultStorage()
  const profileDir = path.join(storage, 'app-profile')
  fs.mkdirSync(profileDir, { recursive: true, mode: 0o700 })
  const startedAt = Date.now()
  const child = spawn(browser.path, [
    '--app=' + url,
    '--user-data-dir=' + profileDir,
    '--no-first-run',
    '--no-default-browser-check',
    '--window-size=1360,920'
  ], { stdio: 'ignore', detached: false })
  let closing = false
  child.once('exit', () => {
    if (!closing && options.onClose && Date.now() - startedAt > 2500) options.onClose()
  })
  return {
    opened: true,
    mode: 'app',
    browser: browser.kind,
    close() {
      closing = true
      if (!child.killed) child.kill()
    }
  }
}

function pickFolder() {
  return new Promise((resolve, reject) => {
    if (process.platform === 'win32') {
      const script = [
        'Add-Type -AssemblyName System.Windows.Forms',
        '[System.Windows.Forms.Application]::EnableVisualStyles()',
        '$owner = New-Object System.Windows.Forms.Form',
        '$owner.TopMost = $true',
        '$dlg = New-Object System.Windows.Forms.FolderBrowserDialog',
        '$dlg.Description = "Select a trusted project folder for UndoAI"',
        '$dlg.UseDescriptionForTitle = $true',
        'if ($dlg.ShowDialog($owner) -eq [System.Windows.Forms.DialogResult]::OK) { [Console]::Out.Write($dlg.SelectedPath) }',
        '$owner.Dispose()'
      ].join('; ')
      execFile('powershell.exe', ['-NoProfile', '-Sta', '-Command', script], { timeout: 120000, windowsHide: true }, (err, stdout) => {
        if (err) return reject(Error('Folder dialog unavailable. Enter the folder path manually.'))
        const picked = String(stdout || '').trim()
        resolve(picked || null)
      })
      return
    }
    if (process.platform === 'darwin') {
      execFile('osascript', ['-e', 'POSIX path of (choose folder with prompt "Select a trusted project folder for UndoAI")'], { timeout: 120000 }, (err, stdout) => {
        if (err) return resolve(null)
        resolve(String(stdout || '').trim() || null)
      })
      return
    }
    execFile('zenity', ['--file-selection', '--directory', '--title=Select project folder for UndoAI'], { timeout: 120000 }, (err, stdout) => {
      if (err) return resolve(null)
      resolve(String(stdout || '').trim() || null)
    })
  })
}

module.exports = { defaultStorage, findBrowser, openAppWindow, pickFolder }
