const path = require('node:path')
const fs = require('node:fs')
const {execFileSync, fork, spawn} = require('node:child_process')
const draft = require('./playwright-draft.cjs')

function git(cwd,...args) {
  return execFileSync('git',args,{cwd,encoding:'utf8',windowsHide:true,stdio:['ignore','pipe','pipe'],maxBuffer:16*1024*1024}).trimEnd()
}

function inspect(folder, candidate='HEAD', baseline) {
  const project = {folder, files:[], candidate, baseline:baseline ?? candidate+'^'}
  try { project.root = git(folder,'rev-parse','--show-toplevel') }
  catch { return {...project, issue:'Choose an app folder with Git history.'} }
  const root = project.root
  const resolve = ref => git(root,'rev-parse','--verify','--end-of-options',ref+'^{commit}')
  try { project.head = resolve(candidate) }
  catch { return {...project,issue:'Choose a saved commit or branch for your changes.'} }
  project.dirty = Boolean(git(root,'status','--porcelain'))
  const names = git(root,'ls-tree','-rz','--name-only',project.head).split('\0')
  const configs = names.filter(f=>/(^|\/)playwright\.config\.[cm]?[jt]s$/.test(f)).map(f=>path.posix.dirname(f))
  const selected = path.relative(root,folder).split(path.sep).join('/')
  for (const name of names.filter(f=>/\.(test|spec)\.[cm]?[jt]sx?$/.test(f))) {
    const dir = configs.filter(d=>d==='.' || name.startsWith(d+'/')).sort((a,b)=>b.length-a.length)[0]
    if (!dir || selected && !name.startsWith(selected+'/') || !names.includes(path.posix.join(dir,'package-lock.json'))) continue
    const source = git(root,'show',project.head+':'+name)
    const titles = [...source.matchAll(/\b(?:test|it)(?:\.(?:only|skip|fixme))?\s*\(\s*(['"\x60])([^\n]*?)\1/g)].map(m=>m[2])
    project.files.push({name,dir,test:path.posix.relative(dir,name),titles})
  }
  try { project.base = resolve(project.baseline) }
  catch { project.issue='Choose an earlier saved commit. A first commit has no previous version to compare.' }
  if (!project.issue && !project.files.length) project.issue='This app needs a committed Playwright test, configuration and npm lockfile before you can run a comparison.'
  return project
}

module.exports = function service(remember) {
  let project, child, completion, job={phase:'Idle'}
  function cancel() { if(child?.connected) child.send({cancel:true}) }
  async function action(route,body) {
    if(route==='status') return job
    if(route==='cancel'){cancel();return job}
    if(child) throw Error('Wait for the current check to finish or cancel it.')
    if(route==='select'){
      project=inspect(fs.realpathSync(body.folder),body.candidate || 'HEAD',body.baseline || undefined)
      if(project.root) remember(project.folder,path.basename(project.folder))
      job={phase:'Idle'}
      return project
    }
    if(route==='evidence'){
      if(!job.result?.evidence) throw Error('Run a check first.')
      const open=spawn(process.platform==='win32'?'explorer.exe':process.platform==='darwin'?'open':'xdg-open',[job.result.evidence],{windowsHide:true,stdio:'ignore'})
      open.on('error',()=>{});open.unref()
      return {folder:job.result.evidence}
    }
    const file=project?.files.find(f=>f.name===body.file)
    if(!file) throw Error('Select a check from this project.')
    if(route==='draft') {
      if(!body.instruction?.trim()) throw Error('Describe the customer action and expected result.')
      return {code:await draft(project.root,file.name,body.instruction)}
    }
    if(route!=='run' || project.issue) throw Error(project.issue || 'Unknown action.')
    job={phase:'Preparing copies'}
    const env={...process.env}
    delete env.GEMINI_API_KEY
    delete env.FEATHERLESS_API_KEY
    const worker=fork(__filename,[],{cwd:project.root,env,stdio:['ignore','ignore','ignore','ipc'],windowsHide:true})
    child=worker
    worker.on('message',message=>{ job=message })
    worker.on('error',err=>{job={phase:'Done',result:{verdict:'inconclusive',reason:err.message}}})
    completion=new Promise(resolve=>worker.once('close',()=>{
      if(!job.result) job={phase:'Done',result:{verdict:'inconclusive',reason:'The check stopped before it produced a report.'}}
      child=null;resolve()
    }))
    worker.send({args:['--base',project.base,'--candidate',project.head,'--project',file.dir,'--test',file.test]})
    return job
  }
  return {action,async close(){cancel();await completion}}
}

if(require.main===module){
  const controller=new AbortController()
  process.on('disconnect',()=>controller.abort())
  process.on('message',async message=>{
    if(message.cancel){controller.abort();return}
    try {
      await require('./branch-check.cjs')(message.args,controller.signal,{
        progress:phase=>process.send?.({phase}),
        result:result=>process.send?.({phase:'Done',result})
      })
    } finally {if(process.connected)process.disconnect()}
  })
}
