// ShadowOS application profile. Only the contract's explicit text assets are routed.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto')
const { chromium }=require('playwright-core')
const origin='https://shop.undoai.invalid'
const types={html:'text/html',css:'text/css',js:'text/javascript',mjs:'text/javascript',json:'application/json',svg:'image/svg+xml'}
const fail=message=>{throw Error(message)}
function profile(spec,root,db,q){
 const {file,assets,entry,api,steps,tests}=spec
 if(!Array.isArray(assets)||!assets.length||assets.length>120||!assets.includes(entry)||!entry.endsWith('.html')||
 !assets.includes(file)||api&&(!assets.includes(api)||api===entry))fail('Invalid application manifest')
 if(!Array.isArray(steps)||steps.length>40||!tests.length||tests.length>20)fail('Provide up to 40 actions and 1–20 assertions')
 for(const s of steps){
 if(!['click','fill','wait'].includes(s.action)||typeof s.selector!=='string'||s.action==='fill'&&typeof s.value!=='string')fail('Unknown browser action')
 }
 for(const t of tests){
 if(typeof t.name!=='string'||typeof t.selector!=='string'||!['text','value','color','background','visible'].includes(t.read)||
 typeof t.expect!==(t.read==='visible'?'boolean':'string')||typeof t.preserve!=='boolean'||
 !Number.isInteger(t.at)||t.at<0||t.at>steps.length)fail('Invalid browser assertion')
 }
 const map=new Map(),key=crypto.createHash('sha256')
 const lookup=db.prepare('SELECT body FROM state WHERE file=?')
 for(const name of assets){
 if(typeof name!=='string'||!/^[-a-zA-Z0-9_./]+$/.test(name)||name.split('/').some(x=>!x||x.startsWith('.'))||
 !Object.hasOwn(types,name.split('.').pop())||map.has(name))fail('Unsupported application asset')
 const absolute=path.join(root,name)
 const st=fs.lstatSync(absolute)
 if(!st.isFile()||st.nlink!==1||st.size>262144||fs.realpathSync(absolute)!==absolute)fail('Unsupported file: '+name)
 const body=lookup.get(path.normalize(name))?.body
 if(body===undefined||!fs.readFileSync(absolute).equals(Buffer.from(body)))fail('Missing or changed asset: '+name)
 map.set(name,body)
 key.update(JSON.stringify([name,body]))
 }
 if(map.get(file)!==q.old)fail('Proposal baseline changed')
 return {spec,map,hash:key.digest('hex')}
}
async function compare(profile,replacement,execute){
 const {spec,map}=profile
 const browser=await chromium.launch({channel:process.env.UNDOAI_BROWSER||'chrome',headless:true,chromiumSandbox:true,timeout:12000})
 let expired=false
 const stop=setTimeout(()=>{expired=true;browser.close().catch(()=>{})},35000)
 async function scenario(files){
 const ctx=await browser.newContext({viewport:{width:1000,height:630},serviceWorkers:'block',acceptDownloads:false,offline:true,reducedMotion:'reduce'})
 const errors=new Set(),values=[],shots=[]
 let requests=0,apiCalls=0
 try{
 await ctx.routeWebSocket('**/*',ws=>{errors.add('WebSocket blocked');ws.close()})
 await ctx.route('**/*',async route=>{
 try{
 const req=route.request(),u=new URL(req.url()),name=decodeURIComponent(u.pathname.slice(1))
 if(++requests>200||u.origin!==origin)throw Error('External or excessive request')
 const headers={'cache-control':'no-store','content-security-policy':"default-src 'none'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; form-action 'none'; base-uri 'none'; frame-src 'none'; object-src 'none'; worker-src 'none'"}
 if(spec.api&&name.startsWith('api/')){
 const body=req.postData()||''
 if(++apiCalls>12||body.length>8192)throw Error('API request limit')
 const input={method:req.method(),path:u.pathname,query:u.search,body}
 const code=files.get(spec.api)
 const [result]=await execute({before:code,after:code,tests:[{fn:'handle',args:[input]}],apiOnly:true})
 if(result.base.error||typeof result.base.value!=='string')throw Error('API handler failed')
 JSON.parse(result.base.value)
 return await route.fulfill({headers,contentType:'application/json',body:result.base.value})
 }
 if(!files.has(name)||name===spec.api||req.method()!=='GET')throw Error('Unlisted resource')
 await route.fulfill({headers,contentType:types[name.split('.').pop()]+'; charset=utf-8',body:files.get(name)})
 }catch(e){errors.add(e.message.slice(0,160));await route.abort().catch(()=>{})}
 })
 const page=await ctx.newPage()
 ctx.on('page',p=>{errors.add('Unexpected window');p.close().catch(()=>{})})
 page.on('pageerror',e=>errors.add(e.message.slice(0,160)))
 page.on('dialog',d=>{errors.add('Unexpected dialog');d.dismiss().catch(()=>{})})
 page.setDefaultTimeout(2200)
 const locate=selector=>page.locator('css='+selector)
 async function read(t){
 const loc=locate(t.selector)
 if(t.read==='visible')return loc.isVisible()
 await loc.waitFor({state:'attached'})
 if(t.read==='text')return (await loc.innerText()).trim()
 if(t.read==='value')return loc.inputValue()
 return loc.evaluate((el,k)=>getComputedStyle(el)[k],t.read==='color'?'color':'backgroundColor')
 }
 const start=Date.now()
 await page.goto(origin+'/'+spec.entry,{waitUntil:'load',timeout:6500})
 let failure
 for(let i=0;i<=spec.steps.length;i++){
 if(i&&!failure){
 const s=spec.steps[i-1],loc=locate(s.selector)
 try{
 if(s.action==='click')await loc.click()
 else if(s.action==='fill')await loc.fill(s.value)
 else await loc.waitFor({state:'visible'})
 }catch{failure='Step '+i+' failed: '+s.selector;errors.add(failure)}
 }
 for(const [index,t] of spec.tests.entries()){
 if(t.at!==i)continue
 try{
 if(failure)throw Error(failure)
 const value=await read(t)
 if(typeof value==='string'&&value.length>512)throw Error('Long result')
 values[index]={value}
 }catch{values[index]={error:failure||'Cannot read '+t.selector}}
 }
 if(i===spec.steps.length||spec.capture===i){
 shots.push({at:i,data:(await page.screenshot({type:'jpeg',quality:82,animations:'disabled'})).toString('base64')})
 }
 }
 return {values,shots,requests,apiCalls,ms:Date.now()-start,errors:[...errors].slice(0,5)}
 }finally{await ctx.close().catch(()=>{})}
 }
 try{
 const before=await scenario(map)
 const after=await scenario(new Map(map).set(spec.file,replacement))
 const rows=spec.tests.map((t,i)=>{
 const base=before.values[i],next=after.values[i]
 return {...t,base,next,pass:next.value===t.expect&&(!t.preserve||base.value===t.expect)}
 })
 if(before.errors.length||after.errors.length){
 const status=r=>r.errors.length?{error:r.errors.join(' · ')}:{value:'Clean'}
 rows.push({name:'Runtime and requests',base:status(before),next:status(after),pass:false,expect:'Clean'})
 }
 const stats=r=>({requests:r.requests,apiCalls:r.apiCalls,ms:r.ms})
 return {rows,stats:[stats(before),stats(after)],shots:[before.shots,after.shots]}
 }catch(e){if(expired)fail('Application comparison exceeded 35 seconds');throw e}
 finally{clearTimeout(stop);await browser.close()}
}
module.exports={profile,compare}
