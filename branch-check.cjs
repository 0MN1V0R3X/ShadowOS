const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { execFileSync, spawn, spawnSync } = require('node:child_process')

function git(cwd, ...args) {
  return execFileSync('git', process.platform === 'win32' ? ['-c','core.longpaths=true',...args] : args, {cwd, encoding:'utf8', windowsHide:true, stdio:['ignore','pipe','pipe']}).trim()
}

function options(args) {
  const out = {base:'main', candidate:'HEAD',project:'.'}
  for (let i = 0; i < args.length; i += 2) {
    const name = args[i].slice(2)
    if (!['--base','--candidate','--test','--project'].includes(args[i]) || !args[i+1] || args[i+1].startsWith('-')) throw Error('Usage: undoai check --base main --candidate HEAD --test tests/checkout.spec.ts')
    out[name] = args[i+1]
  }
  if (!out.test || path.isAbsolute(out.test) || out.test.split(/[\\/]/).some(x => !x || x === '..' || x === '.') || !/\.(spec|test)\.[cm]?[jt]sx?$/.test(out.test)) throw Error('Supply a repository-relative test file.')
  if (out.project !== '.' && !/^[\w.-]+(?:\/[\w.-]+)*$/.test(out.project)) throw Error('Invalid project directory')
  if (out.project.split('/').includes('..')) throw Error('Project must be inside the repository')
  out.test = out.test.replaceAll('\\','/')
  return out
}

function run(command, args, cwd, env, log, signal, timeout) {
  return new Promise((resolve,reject) => {
    signal.throwIfAborted()
    const fd = fs.openSync(log,'a')
    let child
    try { child = spawn(command,args,{cwd,env,stdio:['ignore',fd,fd],windowsHide:true,detached:process.platform !== 'win32'}) }
    finally { fs.closeSync(fd) }
    let reason
    function stop() {
      reason = signal.aborted ? 'Interrupted' : 'Time limit exceeded'
      if (!child.pid) return
      if (process.platform === 'win32') spawnSync('taskkill',['/pid',String(child.pid),'/T','/F'],{windowsHide:true,stdio:'ignore'})
      else { try { process.kill(-child.pid,'SIGKILL') } catch {} }
    }
    const timer = setTimeout(stop,timeout)
    signal.addEventListener('abort',stop,{once:true})
    child.once('error',reject)
    child.once('close',code => {
      clearTimeout(timer)
      signal.removeEventListener('abort',stop)
      if (reason) reject(Error(reason))
      else resolve(code)
    })
  })
}

function observations(report, file, tree) {
  if (report.errors?.length) throw Error(report.errors[0].message || 'Runner error')
  const rows = []
  function visit(suite, titles) {
    for (const spec of suite.specs || []) for (const test of spec.tests) {
      const result = test.results.at(-1)
      const errors = result?.errors || []
      const assertion = errors.length > 0 && errors.every(e => /expect\s*\(/.test(e.message || '') && /Expected|Received|Matcher error/i.test(e.message || '') && !/Matcher error/i.test(e.message || ''))
      const state = result?.status === 'passed' ? 'pass' : result?.status === 'failed' && assertion ? 'assertion' : 'inconclusive'
      rows.push({id:JSON.stringify([test.projectName,...titles,spec.title]),file:path.relative(tree,path.resolve(report.config.rootDir,spec.file)),state:test.expectedStatus === 'passed' ? state : 'inconclusive',message:errors[0]?.message})
    }
    for (const child of suite.suites || []) visit(child,[...titles,child.title])
  }
  visit(report,[])
  if (!rows.length || rows.some(r => r.file.replaceAll('\\','/') !== file)) throw Error('Selected test missing or additional files ran')
  return rows
}

async function compare(argv, signal, observer = {}) {
  const controller = new AbortController()
  const interrupt = () => controller.abort()
  const dir = fs.mkdtempSync(path.join(os.tmpdir(),'undoai-check-'))
  const summary = {verdict:'inconclusive',exitCode:2, evidence:dir}
  const trees = []
  let root
  signal?.addEventListener('abort',interrupt,{once:true})
  process.on('SIGINT',interrupt)
  process.on('SIGTERM',interrupt)
  try {
    const opts = options(argv)
    root = git(process.cwd(),'rev-parse','--show-toplevel')
    const resolve = ref => git(root,'rev-parse','--verify','--end-of-options',ref+'^{commit}')
    Object.assign(summary,{base:resolve(opts.base),candidate:resolve(opts.candidate),test:opts.test})
    const changed = git(root,'diff','--name-only','-z',summary.base,summary.candidate).split('\0').filter(Boolean)
    const testPath = path.posix.join(opts.project,opts.test)
    const folder = path.posix.dirname(testPath)
    if (changed.some(f => f === testPath || f.startsWith(folder+'/') || /(^|\/)(tests?|e2e|fixtures?|test-utils|playwright)(\/|\.config\.)/.test(f))) throw Error('Test, fixture or configuration changed. Select revisions with common test inputs.')
    for (const side of ['base','candidate']) {
      observer.progress?.(side === 'base' ? 'Checking the earlier version' : 'Checking your change')
      const checkout = path.join(dir,side)
      const tree = path.join(checkout,opts.project)
      git(root,'worktree','add','--quiet','--detach',checkout,summary[side])
      trees.push(checkout)
      const rel = path.relative(fs.realpathSync(checkout),fs.realpathSync(tree))
      if (rel.startsWith('..') || path.isAbsolute(rel)) throw Error('Project resolved outside checkout')
      const evidence = path.join(dir,side+'-results')
      fs.mkdirSync(evidence)
      const log = path.join(evidence,'runner.log')
      const env = {...process.env,CI:'1',UNDOAI_TEST_STATE_DIR:path.join(evidence,'state'),PLAYWRIGHT_JSON_OUTPUT_FILE:path.join(evidence,'report.json'),FORCE_COLOR:'0'}
      fs.mkdirSync(env.UNDOAI_TEST_STATE_DIR)
      const configs = fs.readdirSync(tree).filter(f => /^playwright\.config\.[cm]?[jt]s$/.test(f))
      if (configs.length !== 1 || !fs.existsSync(path.join(tree,opts.test)) || !fs.existsSync(path.join(tree,'package-lock.json'))) throw Error('Requires one root Playwright config, selected test and npm lockfile')
      const install = process.platform === 'win32' ? [process.env.ComSpec,['/d','/c','npm.cmd ci --no-audit --no-fund']] : ['npm',['ci','--no-audit','--no-fund']]
      if (await run(...install,tree,env,log,controller.signal,300000) !== 0) throw Error(side+' npm ci failed: '+log)
      const cli = require.resolve('@playwright/test/cli',{paths:[tree]})
      const wrapper = path.join(tree,'.undoai-'+require('node:crypto').randomUUID()+'.config.ts')
      fs.writeFileSync(wrapper,[
        'import config from '+JSON.stringify('./'+configs[0]),
        'const servers = [config.webServer].flat().filter(Boolean)',
        'if (!servers.length) throw Error("Configure a local Playwright webServer")',
        'export default {...config, webServer: servers.map(s => ({...s, reuseExistingServer:false}))}'
      ].join('\n'),{flag:'wx'})
      const filter = opts.test.split('/').map(s => s.replace(/[.*+?^$\x7b\x7d()|[\]\\]/g,'\\$&')).join('[/\\\\]')+'$'
      if (side === 'candidate') {
        const listFile = path.join(evidence,'changed-tests.json')
        const listed = await run(process.execPath,[cli,'test',filter,'--config',wrapper,'--list','--only-changed',summary.base,'--pass-with-no-tests','--reporter=json'],tree,{...env,PLAYWRIGHT_JSON_OUTPUT_FILE:listFile},log,controller.signal,60000)
        if (listed !== 0 || !fs.existsSync(listFile)) throw Error('Could not compare Playwright test dependencies: '+log)
        const listing = JSON.parse(fs.readFileSync(listFile))
        if (listing.errors?.length || listing.suites?.length) throw Error('Playwright detected changed test inputs or collection errors.')
      }
      const code = await run(process.execPath,[cli,'test',filter,'--config',wrapper,'--reporter=json','--workers=1','--retries=0','--trace=retain-on-failure','--output',path.join(evidence,'artifacts')],tree,env,log,controller.signal,300000)
      if (!fs.existsSync(env.PLAYWRIGHT_JSON_OUTPUT_FILE)) throw Error(side+' produced no report: '+log)
      const rows = observations(JSON.parse(fs.readFileSync(env.PLAYWRIGHT_JSON_OUTPUT_FILE)),opts.test,tree)
      summary[side+'Tests'] = rows
      if (rows.some(r => r.state === 'inconclusive') || (code !== 0 && rows.every(r => r.state === 'pass'))) throw Error(side+' skipped a test or encountered an execution error: '+log)
      if (side === 'base' && rows.some(r => r.state !== 'pass')) throw Error('Baseline failed: '+rows.find(r => r.state !== 'pass').message)
    }
    if (JSON.stringify(summary.baseTests.map(r=>r.id).sort()) !== JSON.stringify(summary.candidateTests.map(r=>r.id).sort())) throw Error('Different tests collected')
    const failure = summary.candidateTests.find(r=>r.state === 'assertion')
    summary.verdict = failure ? 'regression' : 'passed'
    summary.exitCode = failure ? 1 : 0
    if (failure) summary.reason = failure.message
  } catch (err) { summary.reason = err.message }
  finally {
    for (const tree of trees.reverse()) {
      try { git(root,'worktree','remove','--force',tree) }
      catch { summary.cleanupError = 'Worktree cleanup failed: '+tree; summary.exitCode = 2; summary.verdict = 'inconclusive' }
    }
    signal?.removeEventListener('abort',interrupt)
    process.off('SIGINT',interrupt)
    process.off('SIGTERM',interrupt)
  }
  fs.writeFileSync(path.join(dir,'summary.json'),JSON.stringify(summary,null,2))
  if (observer.result) observer.result(summary)
  else console.log(JSON.stringify(summary,null,2))
  return summary.exitCode
}
module.exports = compare
