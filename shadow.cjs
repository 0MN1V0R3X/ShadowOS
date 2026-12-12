const {Worker,isMainThread,parentPort,workerData}=require('node:worker_threads')
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto')
const digest=s=>crypto.createHash('sha256').update(s).digest('hex')
function execute(input){
 return new Promise((resolve,reject)=>{
 const w=new Worker(__filename,{workerData:input})
 const timer=setTimeout(()=>end(Error('ShadowOS time limit reached')),7000)
 function end(error,value){clearTimeout(timer);w.terminate();error?reject(error):resolve(value)}
 w.once('message',m=>end(m.error?Error(m.error):null,m.rows))
 w.once('error',end)
 w.once('exit',()=>{clearTimeout(timer);reject(Error('Shadow worker stopped'))})
 })
}
async function run(){
 const Q=await require('quickjs-emscripten').getQuickJS()
 const {tests,before,after}=workerData
 function evaluate(source,t){
 const vm=Q.newContext()
 try{
 vm.runtime.setMemoryLimit(12*1024*1024)
 vm.runtime.setMaxStackSize(256*1024)
 const until=Date.now()+80
 vm.runtime.setInterruptHandler(()=>Date.now()>until)
 const code=source.replace(/^(\s*)export\s+(?=function\s)/gm,'$1')
 const load=vm.evalCode('"use strict";\n'+code+'\n;', 'snapshot.js',{type:'global'})
 if(load.error){load.error.dispose();return {error:'Script failed or exceeded limits'}}
 load.value.dispose()
 const args=JSON.stringify(t.args).replace(/[\u0080-\uffff]/g,c=>'\\u'+c.charCodeAt(0).toString(16).padStart(4,'0'))
 const result=vm.evalCode(t.fn+'(...'+args+')')
 if(result.error){result.error.dispose();return {error:'Call failed or exceeded limits'}}
 const h=result.value
 try{
 if(!['number','boolean','string'].includes(vm.typeof(h))&&!vm.eq(h,vm.null))return {error:'Expected a scalar result'}
 const value=vm.dump(h)
 if(typeof value==='string'&&value.length>(workerData.apiOnly?16384:240)||typeof value==='number'&&!Number.isFinite(value))return {error:'Invalid result'}
 return {value}
 }finally{h.dispose()}
 }finally{vm.dispose()}
 }
 const rows=tests.map(t=>{
 const base=evaluate(before,t),next=workerData.apiOnly?base:evaluate(after,t)
 return {...t,base,next,pass:next.value===t.expect&&(!t.preserve||base.value===t.expect)}
 })
 parentPort.postMessage({rows})
}
if(!isMainThread)run().catch(e=>parentPort.postMessage({error:e.message}))
module.exports=function guard(root,db){
 const config=path.join(root,'.undoai-intent.json')
 db.exec('CREATE TABLE IF NOT EXISTS guard_mode(enabled INTEGER)')
 function read(){
 const st=fs.lstatSync(config,{throwIfNoEntry:false})
 if(!st)return null
 if(!st.isFile()||st.nlink!==1||st.size>65536)throw Error('Invalid intent file')
 return fs.readFileSync(config,'utf8')
 }
 const initial=read()
 if(initial!==null)db.exec('INSERT INTO guard_mode SELECT 1 WHERE NOT EXISTS(SELECT 1 FROM guard_mode)')
 const enabled=!!db.prepare('SELECT enabled FROM guard_mode').get()
 const reports=new Map(),images=new Map()
 let generation=0
 let running=false
 function policy(q){
 const raw=read()
 if(raw!==initial)throw Error('Intent changed. Restart and review again.')
 if(!enabled)return null
 if(raw===null)throw Error('Restore the missing .undoai-intent.json and restart.')
 const spec=JSON.parse(raw),tests=spec.tests
 if(spec.mode==='application'){
 if(spec.file!==q.file.split(path.sep).join('/')||!spec.intent?.trim()||!Array.isArray(tests))throw Error('Application contract does not cover this proposal')
 const app=require('./application.cjs').profile(spec,root,db,q)
 return {app,intent:spec.intent,tests,key:digest(JSON.stringify([q.id,q.body,raw,app.hash]))}
 }
 if(spec.mode&&spec.mode!=='function')throw Error('Unknown test mode')
 if(spec.file!==q.file.split(path.sep).join('/')||!/\.[mc]?js$/i.test(q.file))throw Error('No matching JavaScript contract. Approval blocked.')
 if(typeof spec.intent!=='string'||!spec.intent.trim()||!Array.isArray(tests)||!tests.length||tests.length>20)throw Error('Provide intent and 1–20 tests.')
 for(const t of tests){
 if(typeof t.name!=='string'||typeof t.fn!=='string'||!/^[$A-Za-z_][$\w]*$/.test(t.fn)||!Array.isArray(t.args)||typeof t.preserve!=='boolean'||!(t.expect===null||['number','string','boolean'].includes(typeof t.expect)))throw Error('Invalid IntentGuard test definition.')
 }
 return {intent:spec.intent,tests,key:digest(JSON.stringify([q.id,q.file,q.old,q.body,raw]))}
 }
 function invalidate(file){
 generation++
 for(const [id,report] of reports)if(report.file===file||report.assets?.includes(file.split(path.sep).join('/'))){reports.delete(id);images.delete(id)}
 }
 function info(q){
 try{
 if(db.prepare('SELECT body FROM state WHERE file=?').get(q.file)?.body!==q.old){
 invalidate(q.file)
 return {enabled:true,error:'The file changed. Import a fresh proposal before approval.'}
 }
 const p=policy(q)
 if(!p)return {enabled:false}
 const report=reports.get(q.id)
 return {enabled:true,application:!!p.app,intent:p.intent,total:p.tests.length,report:report?.key===p.key?report:null}
 }catch(e){return {enabled:true,error:e.message}}
 }
 return {info,enabled,invalidate,pictures(q){return info(q).report?images.get(q.id)||[]:[]}, 
 async test(q){
 if(!q||q.status!=='Pending')throw Error('Proposal closed')
 const p=policy(q)
 if(!p||running)throw Error('No contract or shadow run already active')
 running=true;reports.delete(q.id);images.delete(q.id)
 const version=generation
 try{
 const result=p.app?await require('./application.cjs').compare(p.app,q.body,execute):{rows:await execute({before:q.old,after:q.body,tests:p.tests})}
 const {rows}=result
 if(p.app&&generation!==version)throw Error('Workspace changed during run. Compare again.')
 if(policy(q).key!==p.key)throw Error('Requirements changed')
 const passed=rows.every(t=>t.pass&&!t.base.error&&!t.next.error)
 if(info(q).error)throw Error('The file or intent changed during the comparison.')
 if(result.shots){
 if(images.size>=4)images.delete(images.keys().next().value)
 images.set(q.id,result.shots)
 }
 reports.set(q.id,{file:q.file,rows,key:p.key,passed,stats:result.stats,assets:p.app?.spec.assets})
 return info(q)
 }finally{running=false}
 },
 check(q){
 const p=policy(q)
 if(p&&(!reports.get(q.id)?.passed||reports.get(q.id).key!==p.key))throw Error('IntentGuard requires a passing shadow run.')
 }}
}
