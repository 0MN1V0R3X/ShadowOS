const fs=require('node:fs'),path=require('node:path'),start=require('./undoai.cjs')
async function demo(startOptions){
 const dir=fs.mkdtempSync(path.join(require('os').tmpdir(),'undoai-shadow-')),root=path.join(dir,'shop')
 fs.mkdirSync(root)
 const file='checkout.js'
 const before=`export function total(prices, discount) {
  const sum = prices.reduce((a, b) => a + b, 0)
  return Math.max(0, sum - discount)
}

export function buttonColor() {
  return "gray"
}`
 const good=before.replace('gray','teal')
 const bad=good.replace('Math.max(0, sum - discount)','sum - sum')
 const tests=[
 ['Two items','total',[[500,350],0],850,true],
 ['Discount','total',[[500,350],100],750,true],
 ['Empty basket','total',[[],0],0,true],
 ['No negative totals','total',[[20],40],0,true],
 ['Teal buy button','buttonColor',[],'teal',false]
 ].map(([name,fn,args,expect,preserve])=>({name,fn,args,expect,preserve}))
 const contract={file,intent:'Change the buy button to teal. Preserve totals, discounts and the zero floor.',tests}
 fs.writeFileSync(path.join(root,file),before)
 fs.writeFileSync(path.join(root,'.undoai-intent.json'),JSON.stringify(contract,null,2))
 const app=await start(root,dir,'ShadowOS demo',startOptions)
 const u=new URL(app.url||'http://127.0.0.1/#')
 async function api(route,body){
 if(app.handler){
  const host=startOptions?.host||u.host,token=u.hash.slice(1)||startOptions?.token||''
  let status=200,raw=''
  const req=require('node:stream').Readable.from(body!==undefined?[JSON.stringify(body)]:[])
  req.url='/'+route;req.method='POST';req.headers={host,origin:'http://'+host,authorization:'Bearer '+token}
  const res={setHeader(){},writeHead(s){status=s},end(chunk){raw=chunk?String(chunk):''}}
  await app.handler(req,res)
  return {status,data:JSON.parse(raw||'{}')}
 }
 const r=await fetch(u.origin+'/'+route,{method:'POST',headers:{origin:u.origin,authorization:'Bearer '+u.hash.slice(1)},body:JSON.stringify(body)})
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
 console.log('UndoAI 2.0 · ShadowOS + IntentGuard',root,'\nPrivate dashboard',app.url)
 if(process.platform==='win32')require('child_process').spawn('explorer.exe',[app.url],{windowsHide:true}).unref()
})
