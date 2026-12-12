const fs=require('fs'),assert=require('assert/strict')
;(async()=>{
 const {app,api,root,before,good,file}=await require('./app-demo.cjs')()
 try{
 const read=()=>fs.readFileSync(root+'/'+file,'utf8')
 const run=async id=>{
 const r=await api('shadow/'+id)
 if(r.status!==200)throw Error(r.data.error)
 const report=r.data.report
 console.log(report.rows.map(t=>[t.name,t.base.value??t.base.error,t.next.value??t.next.error]))
 return report
 }
 assert.equal((await api('approve/1')).status,409)
 const bad=await run(2)
 assert.equal(bad.rows.filter(t=>!t.pass).length,3)
 assert(!bad.passed)
 assert.equal((await api('approve/2')).status,409)
 assert.equal(read(),before)
 const shots=(await api('pictures/2',undefined,'GET')).data
 assert.equal(shots[1].length,2)
 assert(shots[1][0].data.length>1000)
 const ok=await run(1)
 assert(ok.passed&&ok.stats.every(x=>x.apiCalls===2))
 assert.equal(read(),before)
 fs.appendFileSync(root+'/shop.css','\n')
 assert.equal((await api('approve/1')).status,409)
 assert.equal(read(),before)
 assert((await run(1)).passed)
 assert.equal((await api('approve/1')).status,200)
 assert.equal(read(),good)
 const state=(await api('state',undefined,'GET')).data
 assert.equal((await api('restore/'+state.events[0].id)).status,200)
 assert.equal(read(),before)
 const js=root+'/shop.js',original=fs.readFileSync(js,'utf8')
 fs.appendFileSync(js,"\nfetch('/undeclared.json').catch(()=>{})")
 const blocked=await api('shadow/2')
 assert(blocked.data.report.rows.some(t=>t.name==='Runtime and requests'&&t.next.error.includes('Unlisted resource')))
 assert.equal((await api('approve/2')).status,409)
 fs.writeFileSync(js,original)
 fs.renameSync(root+'/shop.css',root+'/missing.css')
 assert.equal((await api('shadow/2')).status,409)
 assert.equal((await api('approve/2')).status,409)
 assert.equal(read(),before)
 console.log('PASS missing assets and unlisted request rejection')
 console.log('PASS application gates, screenshots, dependency invalidation, approval and recovery')
 }finally{app.server.close()}
})().catch(e=>{console.error(e);process.exitCode=1})
