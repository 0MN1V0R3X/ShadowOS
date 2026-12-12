const fs=require('node:fs'),path=require('node:path'),start=require('./undoai.cjs')
async function demo(prepare,startOptions){
 const dir=fs.mkdtempSync(path.join(require('os').tmpdir(),'undoai-store-')),root=path.join(dir,'shop')
 fs.cpSync(path.join(__dirname,'store'),root,{recursive:true})
 if(prepare)await prepare(root)
 const contract=JSON.parse(fs.readFileSync(path.join(root,'.undoai-intent.json'),'utf8'))
 const file=contract.file,before=fs.readFileSync(path.join(root,file),'utf8')
 const good=before.replace('#434459','#087c69')
 const bad=good.replace('amount - discount','amount - amount')
 const app=await start(root,dir,'Storefront · Application',startOptions)
 const u=new URL(app.url||'http://127.0.0.1/#')
 async function api(route,body,method='POST'){
 if(app.handler){
  const host=startOptions?.host||u.host,token=u.hash.slice(1)||startOptions?.token||''
  let status=200,raw=''
  const req=require('node:stream').Readable.from(body!==undefined?[JSON.stringify(body)]:[])
  req.url='/'+route;req.method=method;req.headers={host,origin:'http://'+host,authorization:'Bearer '+token}
  const res={setHeader(){},writeHead(s){status=s},end(chunk){raw=chunk?String(chunk):''}}
  await app.handler(req,res)
  return {status,data:JSON.parse(raw||'{}')}
 }
 const r=await fetch(u.origin+'/'+route,{method,headers:{origin:u.origin,authorization:'Bearer '+u.hash.slice(1)},body:JSON.stringify(body)})
 return {status:r.status,data:await r.json()}
 }
 for(const [agent,after] of [['02 · Corrected',good],['01 · Regression',bad]]){
 const res=await api('submit',{file,agent,before,after})
 if(res.status!==200)throw Error(res.data.error)
 }
 return {app,api,root,file,before,good,bad,contract}
}
module.exports=demo
if(require.main===module)demo().then(({app,root})=>{
 console.log('UndoAI · Full application comparison',root,'\nPrivate dashboard',app.url)
 if(process.platform==='win32')require('child_process').spawn('explorer.exe',[app.url],{windowsHide:true}).unref()
})

