// UndoAI native companion | Node 24+ | no npm dependencies
const fs=require('node:fs'), path=require('node:path'), crypto=require('node:crypto')
const {DatabaseSync}=require('node:sqlite')
const http=require('node:http')
const hash=x=>crypto.createHash('sha256').update(x).digest('hex')
const skip=/^(\.|node_modules$|dist$|build$|target$|vendor$|coverage$|out$|__pycache__$|venv$)|secret|credential|password|private.key|^id_rsa|\.min\.|lock\.json$/i
const source=/\.(js|jsx|ts|tsx|mjs|cjs|css|scss|html?|vue|svelte|py|rs|go|java|cpp|c|h|md|txt|json|yaml|yml|toml|sql|rb|php|kt|swift|cs|dart)$/i
function start(folder,storage,label='Project watch'){
 const root=fs.realpathSync(folder)
 if(!fs.statSync(root).isDirectory()||root===path.parse(root).root||root===require('os').homedir())throw Error('Select a specific project directory.')
 const dir=path.resolve(storage,hash(root).slice(0,24))
 const outside=p=>{const r=path.relative(root,p);return r==='..'||r.startsWith('..'+path.sep)||path.isAbsolute(r)}
 if(!outside(dir))throw Error('History must be outside this project.')
 fs.mkdirSync(dir,{recursive:true,mode:0o700})
 if(!outside(fs.realpathSync(dir)))throw Error('Invalid history location')
 const db=new DatabaseSync(path.join(dir,'history.sqlite'))
 db.exec('CREATE TABLE IF NOT EXISTS state(file TEXT PRIMARY KEY,body TEXT); CREATE TABLE IF NOT EXISTS events(id INTEGER PRIMARY KEY,file TEXT,old TEXT,body TEXT,kind TEXT,stamp TEXT,run TEXT); CREATE TABLE IF NOT EXISTS meta(started TEXT)')
 const all=db.prepare('SELECT * FROM state'), put=db.prepare('INSERT OR REPLACE INTO state VALUES(?,?)'), drop=db.prepare('DELETE FROM state WHERE file=?')
 const add=db.prepare('INSERT INTO events(file,old,body,kind,stamp,run) VALUES(?,?,?,?,?,?)')
 const run=label+' · '+crypto.randomUUID().slice(0,6)
 let count=0,ignored=0,warning='',first=true
 function transaction(fn){
 db.exec('BEGIN IMMEDIATE')
 try{fn();db.exec('COMMIT')}catch(e){db.exec('ROLLBACK');throw e}
 }
 function save(file,old,body,kind){
 if(body===null)drop.run(file);else put.run(file,body)
 if(kind)add.run(file,old,body,kind,new Date().toISOString(),run)
 }
 function read(p){
 const st=fs.lstatSync(p)
 if(!st.isFile()||st.nlink!==1||st.size>262144)return
 const bytes=fs.readFileSync(p)
 if(bytes.includes(0))return
 const value=bytes.toString('utf8')
 if(bytes.equals(Buffer.from(value)))return value
 }
 function scan(){
 const next=new Map(),blocked=new Set()
 let total=0,skipped=0,entries=0
 function walk(parent){
 for(const d of fs.readdirSync(path.join(root,parent),{withFileTypes:true})){
 if(++entries>50000)throw Error('Choose a smaller project')
 if(skip.test(d.name))continue
 const file=path.join(parent,d.name),p=path.join(root,file)
 if(d.isSymbolicLink()){blocked.add(file);skipped++;continue}
 if(d.isDirectory()){walk(file);continue}
 if(!source.test(file))continue
 const value=read(p)
 if(value===undefined){blocked.add(file);skipped++;continue}
 total+=Buffer.byteLength(value)
 if(total>32*1024*1024||next.size>=4000)throw Error('Choose a smaller folder (4,000 files / 32 MiB)')
 next.set(file,value)
 }}
 if(fs.realpathSync(root)!==root)throw Error('Project path changed')
 walk('')
 transaction(()=>{
 const baseline=!db.prepare('SELECT * FROM meta').get()
 if(baseline)db.prepare('INSERT INTO meta VALUES(?)').run(new Date().toISOString())
 const prev=new Map(all.all().map(x=>[x.file,x.body]))
 for(const [file,value] of next){
 const old=prev.get(file)??null
 if(old!==value)save(file,old,value,baseline?null:(first?'Offline · ':'')+(old===null?'Created':'Modified'))
 prev.delete(file)
 }
 for(const [file,old] of prev){
 if([...blocked].some(b=>file===b||file.startsWith(b+path.sep)))continue
 if(fs.existsSync(path.join(root,file)))continue
 save(file,old,null,(first?'Offline · ':'')+'Deleted')
 }
 })
 count=next.size;ignored=skipped;warning='';first=false
 }

 db.exec("CREATE TABLE IF NOT EXISTS proposals(id INTEGER PRIMARY KEY,file TEXT,old TEXT,body TEXT,agent TEXT,stamp TEXT,status TEXT DEFAULT 'Pending')")
 function flagsFor(e){
 const flags=[],old=e.old??'',body=e.body??''
 if(e.body===null)flags.push('File deletion')
 else if(!body.trim())flags.push('Empty result')
 else if(body.length<old.length/2)flags.push('More than half the text removed')
 if(/auth|session|payment|billing|checkout|config|package\.json|migration/i.test(e.file))flags.push('Sensitive file name')
 if(/\breturn\s+0\s*;?/.test(body)&&!/\breturn\s+0\s*;?/.test(old))flags.push('New constant zero return')
 return flags
 }
 let latest=[],lastId=-1
 function summary(){
 const top=db.prepare('SELECT max(id) AS n FROM events').get().n
 if(top!==lastId){
 latest=[]
 for(const e of db.prepare('SELECT * FROM events ORDER BY id DESC LIMIT 150').iterate()){
 const {old,body,...meta}=e,flags=flagsFor(e)
 latest.push({...meta,level:flags.some(f=>f!=='Sensitive file name')?2:flags.length,created:old===null,deleted:body===null,size:Math.abs(Buffer.byteLength(body??'')-Buffer.byteLength(old??''))})
 }
 lastId=top
 }
 return latest
 }
 function analyse(e){
 const flags=flagsFor(e),old=e.old??'',body=e.body??''
 const stem=path.parse(e.file).name
 const refs=stem.length<2?[]:db.prepare('SELECT file FROM state WHERE file<>? AND instr(body,?)>0 LIMIT 11').all(e.file,stem).map(x=>x.file)
 return {...e,flags,refs,delta:Buffer.byteLength(body)-Buffer.byteLength(old)}
 }
 function submit(data){
 const {agent,file,before,after}=data
 if(![agent,file,before,after].every(x=>typeof x==='string')||!agent.trim()||agent.length>64||before===after||after.includes('\0')||Buffer.byteLength(after)>262144||Buffer.from(after).toString()!==after)throw Error('Expected agent, file, before and after for a changed UTF-8 file.')
 scan()
 const name=file.split('/').join(path.sep)
 if(db.prepare('SELECT body FROM state WHERE file=?').get(name)?.body!==before)throw Error('File not tracked or baseline differs.')
 return db.prepare('INSERT INTO proposals(file,old,body,agent,stamp) VALUES(?,?,?,?,?)').run(name,before,after,agent,new Date().toISOString()).lastInsertRowid
 }
 const proposal=id=>db.prepare('SELECT * FROM proposals WHERE id=?').get(id)
 function decide(id,approve){
 const q=proposal(id)
 if(q?.status!=='Pending')throw Error('Proposal already resolved')
 if(!approve)return db.prepare("UPDATE proposals SET status='Rejected' WHERE id=?").run(id)
 scan()
 if(db.prepare('SELECT body FROM state WHERE file=?').get(q.file)?.body!==q.old)throw Error('Proposal is stale. Request a fresh diff.')
 apply({file:q.file,body:q.old,old:q.body},q)
 }
 const event=id=>db.prepare('SELECT * FROM events WHERE id=?').get(id)
 function restore(id){
 scan()
 const e=event(id)
 if(!e||db.prepare('SELECT max(id) AS id FROM events WHERE file=?').get(e.file).id!==id)throw Error('A later change exists. Refresh the timeline.')
 apply(e)
 }
 function apply(e,q){
 const p=path.resolve(root,e.file)
 if(outside(p)||!source.test(p)||e.file.split(path.sep).some(x=>skip.test(x)))throw Error('Unsupported path')
 function verify(){
 if(fs.realpathSync(path.dirname(p))!==path.dirname(p))throw Error('Missing or redirected parent folder')
 const st=fs.lstatSync(p,{throwIfNoEntry:false})
 if((st?read(p):null)!==e.body)throw Error('Conflict. Disk contents changed.')
 }
 transaction(()=>{
 verify()
 if(q&&!db.prepare("UPDATE proposals SET status='Approved' WHERE id=? AND status='Pending'").run(q.id).changes)throw Error('Already decided')
 save(e.file,e.body,e.old,q?'Approved · '+q.agent:'Restore')
 if(e.old===null)fs.unlinkSync(p)
 else if(e.body===null)fs.writeFileSync(p,e.old,{flag:'wx',mode:0o600})
 else{
 const temp=path.join(path.dirname(p),'.undoai-'+crypto.randomUUID())
 fs.writeFileSync(temp,e.old,{flag:'wx',mode:fs.statSync(p).mode})
 try{verify();fs.renameSync(temp,p)}finally{if(fs.existsSync(temp))fs.unlinkSync(temp)}
 }
 })
 }
 scan()
 const token=crypto.randomBytes(32).toString('hex')
 let host
 const server=http.createServer(async(req,res)=>{
 res.setHeader('Cache-Control','no-store')
 res.setHeader('Content-Security-Policy',"default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'")
 function send(status,obj){res.writeHead(status,{'Content-Type':'application/json'});res.end(JSON.stringify(obj))}
 if(req.headers.host!==host)return send(403,{})
 if(req.url==='/'&&req.method==='GET'){res.writeHead(200,{'Content-Type':'text/html;charset=utf-8'});return res.end(page)}
 if(req.headers.authorization!=='Bearer '+token)return send(403,{})
 try{
 if(req.method==='POST'&&req.headers.origin==='http://'+host){
 const aiRoute=req.url.match(/^\/(preview|review)\/(event|proposal)\/(\d+)$/)
 if(aiRoute){
 const proposed=aiRoute[2]==='proposal'
 const item=(proposed?proposal:event)(+aiRoute[3])
 if(!item||proposed&&item.status!=='Pending')throw Error('Change unavailable')
 return send(200,await require('./ai.cjs')[aiRoute[1]](item,proposed))
 }
 if(req.url==='/submit'){
 let raw='';req.setEncoding('utf8')
 for await(const part of req){raw+=part;if(raw.length>2000000)throw Error('Proposal too large')}
 return send(200,{id:submit(JSON.parse(raw))})
 }
 const decision=req.url.match(/^\/(approve|reject)\/(\d+)$/)
 if(decision){decide(+decision[2],decision[1]==='approve');return send(200,{ok:true})}
 }
 const detail=req.url.match(/^\/proposal\/(\d+)$/)
 if(detail)return send(200,analyse(proposal(+detail[1])))
 if(req.url==='/state'&&req.method==='GET')return send(200,{root,run,count,ignored,warning,queue:db.prepare("SELECT id,file,agent,status FROM proposals WHERE status='Pending' ORDER BY id DESC").all(),events:summary()})
 const m=req.url.match(/^\/(event|restore)\/(\d+)$/)
 if(m&&m[1]==='event'&&req.method==='GET')return send(200,analyse(event(+m[2])))
 if(m&&m[1]==='restore'&&req.method==='POST'&&req.headers.origin==='http://'+host){restore(+m[2]);return send(200,{ok:true})}
 send(404,{})
 }catch(e){send(409,{error:e.message})}
 })
 const timer=setInterval(()=>{try{scan()}catch(e){warning=e.message}},2000)
 server.on('close',()=>{clearInterval(timer);db.close()})
 return new Promise(resolve=>server.listen(0,'127.0.0.1',()=>{
 host='127.0.0.1:'+server.address().port
 resolve({url:'http://'+host+'/#'+token,server,scan,dir})
 }))
}
module.exports=start
if(require.main===module){
 const folder=process.argv[2]
 if(!folder){console.error('Usage: node undoai.cjs "project folder" "optional session name"');process.exit(1)}
 start(folder,path.join(process.env.LOCALAPPDATA||require('os').homedir(),'.undoai'),process.argv[3]).then(x=>{
 console.log('UndoAI watching',fs.realpathSync(folder),'\nPrivate dashboard:',x.url,'\nLocal history:',x.dir,'\nCtrl+C to stop.')
 if(process.platform==='win32'&&process.argv.includes('--open'))require('child_process').spawn('explorer.exe',[x.url],{windowsHide:true}).unref()
 })
}

const page="<!doctype html><html lang=en><meta charset=utf-8><meta name=viewport content=\"width=device-width,initial-scale=1\"><title>UndoAI · Session inspector</title>\n<style>\n*{box-sizing:border-box}body{margin:0;background:#0b0e13;color:#eef1f6;font:15px 'Segoe UI',sans-serif;--line:#29313c;--mint:#76f1cc}main,header{max-width:1180px;margin:auto;padding:0 4%}header,.row,footer{display:flex;align-items:center;gap:12px;flex-wrap:wrap}header{height:76px}strong{font-size:22px;letter-spacing:-1px}b,.good{color:var(--mint)}small,p,footer{color:#9ba9bb}small,code,label{font:12px Consolas,monospace}label{letter-spacing:1.6px;color:#8c9caf}hr{border:none;border-top:1px solid var(--line);margin:0}button{background:#1a202a;color:inherit;border:1px solid #353d49;border-radius:8px;padding:11px 16px;cursor:pointer;font:600 14px 'Segoe UI'}button:hover{border-color:var(--mint)}button:disabled{opacity:.45;cursor:default}.primary{background:var(--mint);color:#08271e;border-color:transparent}.end{margin-left:auto}h1{letter-spacing:-1.3px;font-size:33px;margin:6px 0}h2{font-size:17px;margin:0}.hero{margin:32px 0 22px}section,article,dialog{background:#12171f;border:1px solid var(--line);border-radius:14px;color:inherit;overflow:hidden}section{padding:20px 24px;background:radial-gradient(ellipse at 65% 120%,#163632,transparent 65%),#12171f}#rail{display:flex;align-items:center;overflow:auto;margin:20px 0 2px;background:linear-gradient(#40505c,#40505c) center/100% 1px no-repeat}#rail button{flex:1;min-width:88px;background:transparent;border:none;padding:4px;color:#93a3b8;font:12px Consolas}i{display:block;margin:11px auto;background:currentColor;width:11px;height:11px;border-radius:50%;box-shadow:0 0 0 5px #141c23}#rail .active,#rail button:hover{color:var(--mint)}.active i{outline:2px solid;outline-offset:4px}#rail .danger,.bad{color:#ff939a}.grid{display:grid;grid-template-columns:31% minmax(0,1fr);gap:16px;margin:16px 0}.pad{padding:19px}.item{display:block;text-align:left;width:100%;border:0;border-radius:0;background:none;border-top:1px solid var(--line);padding:16px 19px;overflow-wrap:anywhere}.item small{display:block;margin-top:7px}.chosen{background:#19302f;box-shadow:inset 3px 0 var(--mint)}#list{max-height:400px;overflow:auto}pre{margin:0;background:#0d1118;overflow:auto;min-height:201px;max-height:365px;padding:15px 0;font:14px/1.9 Consolas,monospace}pre span{display:block;min-width:max-content;padding:0 18px}.del{background:#351e29;color:#ffabb0}.add{background:#12312b;color:#89f1c6}#status{font-size:14px;line-height:1.6}dialog{width:min(460px,94%);padding:26px;overflow:auto}dialog::backdrop{background:#020508bc}p{line-height:1.6;overflow-wrap:anywhere}footer{font-size:13px;margin:22px 0 36px}svg{width:32px} @media(max-width:760px){.grid{grid-template-columns:100%}header{height:auto;padding-block:15px}.end{margin-left:0}#list{max-height:165px}.hero{margin-top:18px}button{padding:10px}h1{font-size:27px}}\nbody{background:#090d12;color:#e7edf5;--line:#252e39;--mint:#61e0bc;color-scheme:dark}main,header{max-width:1480px;padding-inline:4vw}header{height:66px}button,select,input{font:500 13px 'Segoe UI',sans-serif;border:1px solid #313c49;background:#151d27;color:#e1e9f5;border-radius:7px;padding:9px 13px;max-width:100%}button{transition:background .16s,border-color .16s}button:hover{background:#213343}.primary{font-weight:650}.primary:hover{background:#94fada}.hero{margin:21px 0 18px}h1{font-size:29px;margin:0 0 4px}h2{font-size:15px}#folder,#health,#stamp,#note,#impact{overflow-wrap:anywhere;min-width:0}section,article{background:#10161e;border-radius:12px}section{padding:16px 20px;background:linear-gradient(110deg,#121d26,#10151d)}.grid{grid-template-columns:minmax(260px,26%) minmax(0,1fr);gap:14px}.pad{padding:14px 17px}.item{padding:13px 17px}.item:hover{background:#17232d}.chosen,.chosen:hover{background:#16302f}#online{color:var(--mint)}#online.live:before{content:'';display:inline-block;width:7px;height:7px;border-radius:50%;background:var(--mint);margin-right:8px;animation:pulse 2s infinite}@keyframes pulse{50%{box-shadow:0 0 0 5px #65efc522}}#rail{background:repeating-linear-gradient(90deg,#273441 0 1px,transparent 1px 12px) left center/100% 8px no-repeat;margin:12px 0;gap:4px;min-height:66px}#rail button{color:#6ddac1;min-width:40px;height:72px;display:flex;align-items:center;justify-content:center;gap:3px;position:relative}#rail button:hover,#rail .active{background:#e0fbff0a;box-shadow:inset 0 -2px currentColor}#rail .danger,.bad{color:#ff8a95}#rail .warm,.warm{color:#ffc471}#rail .undo,.undo{color:#a899ff}#rail em{width:5px;max-height:55px;background:currentColor;border-radius:2px;animation:rise .38s ease-out}@keyframes rise{from{transform:scaleY(.15)}}#rail .active:after{content:'▾';position:absolute;top:-3px;color:white}#rail::-webkit-scrollbar{height:5px}#rail::-webkit-scrollbar-thumb{background:#40505c}#scrub{width:100%;accent-color:var(--mint);height:5px;padding:0;margin:0;cursor:pointer}#drawer:not([open]){display:none}#drawer{width:min(630px,96%)}#queue{max-height:48vh;overflow:auto}#diff{max-height:400px;overflow:auto;background:#0b1017;min-height:195px;border-block:1px solid var(--line)}.pair{display:grid;grid-template-columns:1fr 1fr}.pair>div{min-width:0;white-space:pre-wrap;overflow-wrap:anywhere;padding:3px 10px;display:flex;tab-size:2;font:13px/1.65 Consolas,monospace}.pair>div+div{border-left:1px solid var(--line)}.pair u{min-width:32px;display:inline-block;text-decoration:none;user-select:none;color:#8595a7;font-size:11px}.pair.head{position:sticky;top:0;background:#151e28;color:#b3c2d4;letter-spacing:1px}.pair.head div{padding:10px 16px;font-size:11px}#impact{line-height:1.6;color:#adbccc}#risk{font-size:12px}#list{max-height:445px}.tag{float:right;margin-left:6px;font:11px Consolas}.legend{gap:16px}.legend small{font-size:11px}#search{width:100%}#sessions{max-width:260px}#demo{padding:10px 14px;margin-bottom:14px;background:#1a2031;border:1px solid #363b58;border-radius:9px}#demo[hidden]{display:none}#demo b{font:600 13px 'Segoe UI'}#demo small{color:#ccd4e5}#visible{font-size:12px}#impact:empty{display:none}\n@media(max-width:840px){.grid{grid-template-columns:100%}header{height:auto;padding:14px 4vw}.hero{gap:10px}.end{margin-left:0}#list{max-height:175px}.pair>div{padding:3px;font-size:11px}.pair u{min-width:20px;font-size:9px}.pad{padding:12px}.legend{gap:8px}.row{gap:8px}#sessions{max-width:100%}section{padding:12px}#stamp{font-size:11px}#status{font-size:12px}}\n@media(prefers-reduced-motion:reduce){*{animation:none!important;transition:none!important}}#aiPanel{background:#19182b;border-block:1px solid #413759;padding:15px 18px;line-height:1.6;font-size:14px;overflow-wrap:anywhere}#aiPanel strong{font:600 14px 'Segoe UI';letter-spacing:0;color:#c6b6ff}#aiPanel div{margin:6px 0}#aiDialog{width:min(720px,94%)}#aiInput{white-space:pre-wrap;overflow-wrap:anywhere;padding:14px;margin-bottom:16px;max-height:44vh}</style>\n<header><svg viewBox=\"0 0 32 32\" fill=\"none\" stroke=\"#76f1cc\" stroke-width=\"3\" stroke-linecap=\"round\" stroke-linejoin=\"round\"><path d=\"M4 14A12 12 0 1 1 7 24M4 5v9h9M17 10v7l5 3\"/></svg><strong>Undo<b>AI</b></strong><small class=end id=online>Connecting…</small><button id=reviews>Review queue</button><button id=upload class=primary>＋ Import proposal</button><input type=file hidden id=proposal accept=\".json\"></header><hr>\n<main><div class=\"hero row\"><div style=\"min-width:0\"><h1>Session timeline</h1><small id=folder></small></div><select id=sessions class=end aria-label=\"Session\"></select><button id=guide>How it works</button></div>\n<div class=row hidden id=demo><label>DEMO / SHOP</label><b id=check></b><small id=hint></small><button class=end id=restart>Replay demo</button></div>\n<section><div class=row><h2 id=count></h2><small id=visible></small><small class=end id=health></small></div>\n<div id=rail></div><input type=range id=scrub aria-label=\"Browse changes from oldest to newest\" min=0 value=0><div class=\"row legend\" style=\"margin-top:12px\"><small id=begin></small><small class=\"end good\">● Routine</small><small class=warm>● Review</small><small class=bad>● High risk</small><small class=undo>● Restore</small><small class=end id=finish></small></div></section>\n<dialog id=drawer><div class=row><h2 id=waiting></h2><button class=end id=close>Close</button></div><p>Proposals need approval before UndoAI writes them. Direct edits appear in Activity.</p><div id=queue></div></dialog>\n<div class=grid><article><div class=\"row pad\"><h2>Activity</h2><select class=end id=filter aria-label=\"Filter activity\"><option value=\"\">All changes</option><option value=\"flag\">Flagged</option><option value=\"undo\">Restores</option></select><input id=search type=search placeholder=\"Search files…\" aria-label=\"Search files\"></div><div id=list></div></article>\n<article><div class=\"row pad\"><h2 id=file style=\"overflow-wrap:anywhere\"></h2><small id=risk class=end></small></div><hr><div class=\"row pad\"><small id=stamp></small><button hidden id=aiOpen class=end style=\"color:#c6b6ff;border-color:#65518f;background:#251e39\">✦ AI review</button><button id=view>After only</button></div><div id=impact style=\"padding:0 19px 15px;overflow-wrap:anywhere;font-size:13px;line-height:1.7\"></div><aside hidden id=aiPanel></aside><div id=diff style=\"position:relative\"></div><div class=\"row pad\"><div id=status style=\"flex:1;min-width:140px\"></div><button hidden id=reject>Reject</button><button hidden class=primary id=approve>Approve & apply</button><button class=primary id=restore>↶ Restore file</button></div></article></div>\n<footer><span id=note></span><button class=end id=report>Export activity log ↓</button></footer></main>\n<dialog id=modal><h2 id=title></h2><p id=body style=\"white-space:pre-line\"></p><div class=row><button id=cancel>Close</button><button class=\"primary end\" id=ok>Confirm restore</button></div></dialog>\n<dialog id=aiDialog><h2>Review this snapshot locally</h2><p>Check the excerpts for sensitive values. Only the displayed change data and review instructions go to Ollama. Long excerpts may be shortened.</p><pre id=aiInput></pre><div class=row><button id=aiCancel>Cancel</button><button class=\"primary end\" id=aiGo>Run local review</button></div></dialog><script>\nconst $=id=>document.getElementById(id)\n\nconst token=location.hash.slice(1)\nlet state,current,after=false,online=false,selected=0,pending=false\nasync function api(route,method='GET',body){\n const r=await fetch('/'+route,{method,body,headers:{Authorization:'Bearer '+token}})\n if(!r.ok)throw Error((await r.json()).error||'Open the private URL printed by the companion.')\n return r.json()\n}\nfunction lines(e){\n const a=e.before.split('\\n'),b=e.value.split('\\n')\n let i=0,j=0\n while(i<a.length&&a[i]===b[i])i++\n while(j<Math.min(a.length,b.length)-i&&a[a.length-j-1]===b[b.length-j-1])j++\n return [...a.slice(0,i).map(x=>['',x]),...a.slice(i,a.length-j).map(x=>['del',x]),...b.slice(i,b.length-j).map(x=>['add',x]),...b.slice(b.length-j).map(x=>['',x])]\n}\n\nfunction split(e){\n if((e.old??'').split('\\n').length+(e.body??'').split('\\n').length>4000){\n const pre=document.createElement('pre');pre.textContent='Large change · full snapshots\\n\\nBEFORE\\n'+(e.old??'')+'\\n\\nAFTER\\n'+(e.body??'');$('diff').append(pre);return\n }\n const a=e.old===null?[]:e.old.split('\\n'),b=e.body===null?[]:e.body.split('\\n')\n let i=0,j=0\n while(i<a.length&&a[i]===b[i])i++\n while(j<Math.min(a.length,b.length)-i&&a[a.length-1-j]===b[b.length-1-j])j++\n const left=a.length-i-j,right=b.length-i-j,span=Math.max(left,right)\n function row(parts,head=false){\n const r=document.createElement('div');r.className='pair'+(head?' head':'')\n for(const [t,num,cls] of parts){\n const c=document.createElement('div');c.className=cls\n if(!head){const n=document.createElement('u');n.textContent=num??'';c.append(n)}\n c.append(t??'');r.append(c)\n }\n $('diff').append(r)\n }\n row([['BEFORE  −'+left,null,''],[e.agent?'PROPOSED  +'+right:'AFTER  +'+right,null,'']],true)\n for(let k=0;k<i+j+span;k++){\n const mid=k>=i&&k<i+span\n const part=(arr,len,cls)=>{\n const n=k<i+span?k:k-span+len\n return mid&&k>=i+len?['',null,'']:[arr[n],n+1,mid?cls:'']\n }\n row([part(a,left,'del'),part(b,right,'add')])\n }\n if(i>4)$('diff').scrollTop=Math.max(0,$('diff').children[i+1]?.offsetTop-$('diff').firstChild.offsetTop-95)||0\n}\nfunction renderDiff(e){\n $('diff').replaceChildren();$('diff').scrollTop=0\n if(!e)return\n if(!after){split(e);return}\n const p=document.createElement('pre')\n for(const [cls,t] of lines({before:e.old??'',value:e.body??''})){\n const span=document.createElement('span');span.className=cls;span.textContent=(cls==='del'?'− ':cls?'+ ':'  ')+t;p.append(span)}\n $('diff').append(p)\n}\nconst reports=new Map()\nlet reviewing=false\nfunction aiPanel(){\n const e=current\n $('aiOpen').hidden=!e\n $('aiOpen').disabled=!online||pending||reviewing\n $('aiOpen').textContent=reviewing?'Reviewing…':'✦ AI review'\n const panel=$('aiPanel')\n panel.replaceChildren();panel.hidden=true\n if(!e)return\n const key=(e.agent?'proposal/':'event/')+e.id\n const result=reports.get(key)\n if(!result)return\n panel.hidden=false\n const title=document.createElement('b')\n title.textContent='✦ '+result.recommendation+'  ·  '+result.model+'  ·  Snapshot #'+e.id\n panel.append(title)\n for(const [label,k] of [['Change','change'],['Impact','impact'],['Reason','reason'],['Test','test']]){\n const line=document.createElement('div'),tag=document.createElement('strong')\n tag.textContent=label+'  ';line.append(tag,result[k]);panel.append(line)\n }\n const hint=document.createElement('small')\n hint.textContent='Advisory only. Check the diff and test before acting.'\n panel.append(hint)\n}\n$('aiOpen').onclick=async()=>{\n if(!current||reviewing)return\n const key=(current.agent?'proposal/':'event/')+current.id\n const dlg=$('aiDialog')\n $('aiGo').hidden=true;$('aiInput').textContent='Preparing preview…'\n dlg.showModal()\n try{\n const p=await api('preview/'+key,'POST')\n $('aiInput').textContent=p.model+' · 127.0.0.1:11434\\n'+p.input.stage+' · '+p.input.operation+' · '+p.input.file+'\\n\\nBEFORE\\n'+(p.input.before??'[absent]')+'\\n\\nAFTER\\n'+(p.input.after??'[absent]')\n $('aiGo').hidden=false\n $('aiGo').onclick=async()=>{\n dlg.close();reviewing=true;aiPanel()\n try{reports.set(key,await api('review/'+key,'POST'))}\n catch(err){alert(err.message)}\n finally{reviewing=false;aiPanel()}\n }\n }catch(err){$('aiInput').textContent=err.message}\n}\n$('aiCancel').onclick=()=>$('aiDialog').close()\n\nfunction draw(){\n aiPanel()\n const e=current\n $('view').hidden=!e\n $('view').textContent=after?'Split view':'Unified view'\n $('restore').disabled=!online||!e||pending||state.events.find(x=>x.file===e.file)?.id!==e.id\n $('file').textContent=e?.file||'Waiting for edits'\n $('risk').textContent=e?.kind||''\n $('stamp').textContent=e?new Date(e.stamp).toLocaleString()+' · '+e.run:'Save an edit in your project to begin.'\n $('restore').textContent=e?.old===null?'Remove created file':e?.body===null?'Recover file':'↶ Restore file'\n $('status').textContent=!e?'Baseline captured on first scan':$('restore').disabled?'Only the latest change per file can be reversed.':e.old===null?'This will remove the file from disk.':'Only this file will change.'\n const proposed=!!e?.agent\n $('restore').hidden=proposed\n for(const id of ['approve','reject']){\n $(id).hidden=!proposed;$(id).disabled=pending||!online||!state.queue.some(q=>q.id===e.id)\n }\n if(proposed){\n $('stamp').textContent='Proposed by '+e.agent+' · '+new Date(e.stamp).toLocaleString()\n $('status').textContent=$('approve').disabled?'Refresh queue before deciding':'Pending · No disk changes yet'\n }\n $('risk').textContent=e?(e.flags.length?'Review suggested':'No rule triggered'):''\n $('risk').className=e?.flags.length?'bad end':'end'\n $('impact').textContent=e?[...e.flags,(e.delta>=0?'+':'')+e.delta+' bytes','Possible references by filename: '+(e.refs.slice(0,10).join(', ')||'none')+(e.refs.length>10?' …':'')].join(' · '):''\n renderDiff(e)\n}\nasync function select(id){\n selected=id;after=false\n try{const e=await api(id<0?'proposal/'+(-id):'event/'+id);if(selected!==id)return;current=e;listing();draw()}catch(err){$('note').textContent=err.message}\n}\nlet shown=[]\nfunction tone(x){return x.kind==='Restore'?'undo':x.level===2?'danger':x.level?'warm':'good'}\nfunction time(x){return x?new Date(x.stamp).toLocaleTimeString('en-GB'):''}\nfunction listing(){\n const id=$('sessions').value\n const runs=[...new Set([state.run,...state.events.map(x=>x.run)])]\n $('sessions').replaceChildren(new Option('All sessions',''),...runs.map(r=>new Option(r,r)))\n $('sessions').value=runs.includes(id)?id:''\n const mode=$('filter').value\n shown=state.events.filter(x=>(!$('sessions').value||x.run===$('sessions').value)&&x.file.toLowerCase().includes($('search').value.toLowerCase())&&(!mode||(mode==='flag'?x.level:x.kind==='Restore')))\n $('visible').textContent=shown.length+' changes  /  '+shown.filter(x=>x.level).length+' flagged'\n $('list').replaceChildren();$('rail').replaceChildren()\n if(!shown.length)$('list').textContent='  No matching changes'\n $('begin').textContent=time(shown.at(-1));$('finish').textContent=time(shown[0])\n $('scrub').max=Math.max(0,shown.length-1);$('scrub').disabled=shown.length<2\n $('scrub').value=Math.max(0,shown.slice().reverse().findIndex(x=>x.id===selected))\n for(const x of shown){\n const a=document.createElement('button'),s=document.createElement('small'),tag=document.createElement('span')\n a.className='item '+(x.id===selected?'chosen':'')\n tag.className='tag '+(tone(x)==='danger'?'bad':tone(x))\n tag.textContent=x.kind==='Restore'?'↶':x.level===2?'HIGH':x.level?'REVIEW':x.created?'NEW':'EDIT'\n a.append(tag,x.file);s.textContent=time(x)+'  ·  '+x.kind;a.append(s)\n a.onclick=()=>select(x.id);$('list').append(a)\n const b=document.createElement('button');b.title='#'+x.id+'  '+x.file+'  ·  '+x.size+' bytes changed (net magnitude)'\n b.setAttribute('aria-label',b.title);b.className=tone(x)+(x.id===selected?' active':'')\n const height=12+Math.log2(x.size+1)*4\n for(const v of [.36,.7,1,.7,.36]){\n const bar=document.createElement('em');bar.style.height=Math.round(height*v)+'px';b.append(bar)\n }\n b.onclick=a.onclick;$('rail').prepend(b)\n }\n const active=$('rail').querySelector('.active')\n if(active)$('rail').scrollLeft=active.offsetLeft-$('rail').offsetLeft-( $('rail').clientWidth-active.clientWidth)/2\n}\nfunction filterRows(){\n listing()\n if(selected<0)return\n if(shown.length&&!shown.some(x=>x.id===selected))select(shown[0].id)\n if(!shown.length){selected=0;current=null;draw();$('file').textContent='No matching changes'}\n}\n$('search').oninput=filterRows\n$('filter').onchange=$('sessions').onchange=filterRows\n$('scrub').oninput=()=>{const x=shown[shown.length-1-Number($('scrub').value)];if(x)select(x.id)}\n$('reviews').onclick=()=>$('drawer').showModal()\n$('close').onclick=()=>$('drawer').close()\nfunction resetFilters(){$('sessions').value='';$('search').value='';$('filter').value=''}\nasync function update(force=false){\n try{\n const next=await api('state'),changed=!online||force||next.events[0]?.id!==state?.events[0]?.id\n online=!next.warning;state=next\n $('online').classList.toggle('live',online)\n $('reviews').textContent='Review queue  ·  '+state.queue.length\n if(state.demo){\n $('demo').hidden=false\n $('check').textContent=state.passed?'✓ Checkout passed · ₹850':'✕ Checkout failed · ₹0 instead of ₹850'\n $('check').style.color=state.passed?'#70edbe':'#ff939e'\n $('hint').textContent=state.passed?'Theme preserved. Select the restore to replay the regression.':'Select cart.ts and restore the previous total.'\n }\n $('waiting').textContent='Review queue · '+state.queue.length\n $('queue').replaceChildren()\n for(const q of state.queue){\n const b=document.createElement('button');b.className='item '+(-q.id===selected?'chosen':'')\n b.textContent=q.agent+'  →  '+q.file;b.onclick=()=>{$(\"drawer\").close();select(-q.id)};$('queue').append(b)\n }\n if(selected<0&&state.queue.some(q=>-q.id===selected)){if(changed)listing();if(!online||$('approve').disabled)draw()}\n else if(selected<0){selected=0;current=null;draw()}\n $('online').textContent=online?'● Watching every 2s':'Scan interrupted'\n $('folder').textContent=state.root\n $('count').textContent=state.count+' tracked files'\n $('health').textContent=state.run+' · '+state.ignored+' skipped links or unsupported files'\n $('note').textContent=state.warning||'Latest 150 changes · Local SQLite history · Source files only'\n if(changed&&selected>=0){\n if(force)resetFilters()\n listing()\n if(shown.length&&(force||!shown.some(x=>x.id===selected)))await select(shown[0].id)\n else draw()\n }\n if(!online)draw()\n }catch(err){online=false;draw();$('online').textContent='Disconnected';$('note').textContent=err.message;$('restore').disabled=true}\n}\n$('guide').onclick=()=>alert('Keep the companion running while your agent works. All writers are recorded together. Select a file change to review it. Stop other writers before restoring. Reversing a restore replays that change. Restart with the same folder to recover history.')\n$('view').onclick=()=>{after=!after;draw()}\n$('restore').onclick=()=>{\n const e=current\n if(!e||!confirm($('restore').textContent+'?\\n'+e.file+'\\nStop other writers first. This changes the file on disk.'))return\n pending=true;draw()\n api('restore/'+e.id,'POST').then(()=>update(true)).catch(err=>alert(err.message)).finally(()=>{pending=false;draw()})\n}\n$('report').onclick=()=>{\n if(!state)return\n const a=document.createElement('a');a.href=URL.createObjectURL(new Blob([JSON.stringify(state.events,null,2)]));a.download='undoai-activity.json';a.click();setTimeout(()=>URL.revokeObjectURL(a.href),2000)\n}\n$('upload').onclick=()=>$('proposal').click()\n$('proposal').onchange=async ev=>{\n const f=ev.target.files[0];if(!f)return\n try{\n if(f.size>2000000)throw Error('Proposal too large')\n const result=await api('submit','POST',await f.text());await update();await select(-result.id)\n }catch(e){alert(e.message)}finally{ev.target.value=''}\n}\nfor(const choice of ['approve','reject'])$(choice).onclick=async()=>{\n const q=current\n if(!q?.agent||!confirm(choice==='approve'?'Apply proposal to '+q.file+'? Stop other writers first.':'Reject proposal for '+q.file+'?'))return\n pending=true;draw()\n try{await api(choice+'/'+q.id,'POST');selected=0;current=null;await update(true)}\n catch(e){alert(e.message)}finally{pending=false;draw()}\n}\n$('restart').onclick=()=>location.reload()\nupdate();setInterval(()=>update(),2000)\n</script></html>\r\n"