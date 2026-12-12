const fs=require('node:fs'),path=require('node:path'),start=require('./undoai.cjs')
async function demo(startOptions){
 const dir=fs.mkdtempSync(path.join(require('node:os').tmpdir(),'undoai-review-')),root=path.join(dir,'shop')
 fs.mkdirSync(root)
 const cart=path.join(root,'cart.js')
 fs.writeFileSync(cart,'export function total(items) {\n  const subtotal = items.reduce((sum,item) => sum + item.price, 0)\n  return subtotal;\n}')
 const app=await start(root,dir,'Checkout demo',startOptions)
 fs.writeFileSync(path.join(root,'theme.css'),'.buy { color: teal; }')
 app.scan()
 fs.writeFileSync(cart,fs.readFileSync(cart,'utf8').replace('return subtotal;', 'return 0;'))
 app.scan()
 if(startOptions?.listen===false)return {app,root,dir}
 console.log('Private dashboard',app.url,'\nScratch folder',dir)
 if(process.argv.includes('--test')){
 try{
 const u=new URL(app.url)
 async function post(route){
 const r=await fetch(u.origin+'/'+route,{method:'POST',headers:{origin:u.origin,authorization:'Bearer '+u.hash.slice(1)}})
 const data=await r.json()
 if(!r.ok)throw Error(data.error)
 return data
 }
 console.log(await post('preview/event/2'))
 console.log(await post('review/event/2'))
 if(!fs.readFileSync(cart,'utf8').includes('return 0;'))throw Error('Unexpected write')
 await post('restore/2')
 if(!fs.readFileSync(cart,'utf8').includes('return subtotal;'))throw Error('Restore failed')
 console.log('PASS read-only AI review and restore')
 }finally{app.server.close()}
 }else if(process.platform==='win32')require('child_process').spawn('explorer.exe',[app.url],{windowsHide:true}).unref()
}
module.exports=demo
if(require.main===module)demo().catch(e=>{console.error(e);process.exitCode=1})
