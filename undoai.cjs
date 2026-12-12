// UndoAI native companion | Node 24+
const fs=require('node:fs'), path=require('node:path'), crypto=require('node:crypto')
const {DatabaseSync}=require('node:sqlite')
const http=require('node:http')
const hash=x=>crypto.createHash('sha256').update(x).digest('hex')
const skip=/^(\.|node_modules$|dist$|build$|target$|vendor$|coverage$|out$|__pycache__$|venv$)|secret|credential|password|private.key|^id_rsa|\.min\.|lock\.json$/i
const source=/\.(js|jsx|svg|ts|tsx|mjs|cjs|css|scss|html?|vue|svelte|py|rs|go|java|cpp|c|h|md|txt|json|yaml|yml|toml|sql|rb|php|kt|swift|cs|dart)$/i
function start(folder,storage,label='Project watch',options={}){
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
 guard.invalidate(file)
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
 const guard=require('./shadow.cjs')(root,db)
 const proposal=id=>db.prepare('SELECT * FROM proposals WHERE id=?').get(id)
 function decide(id,approve){
 const q=proposal(id)
 if(q?.status!=='Pending')throw Error('Proposal already resolved')
 if(!approve)return db.prepare("UPDATE proposals SET status='Rejected' WHERE id=?").run(id)
 scan()
 if(db.prepare('SELECT body FROM state WHERE file=?').get(q.file)?.body!==q.old)throw Error('Proposal is stale. Request a fresh diff.')
 guard.check(q)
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
 const token=options.token||crypto.randomBytes(32).toString('hex')
 let host=options.host||''
 const csp=options.embedded
  ?"default-src 'none'; style-src 'unsafe-inline'; img-src data:; script-src 'unsafe-inline'; connect-src 'self'; frame-ancestors 'self'; base-uri 'none'"
  :"default-src 'none'; style-src 'unsafe-inline'; img-src data:; script-src 'unsafe-inline'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'"
 async function handler(req,res){
 res.setHeader('Cache-Control','no-store')
 res.setHeader('Content-Security-Policy',csp)
 function send(status,obj){res.writeHead(status,{'Content-Type':'application/json'});res.end(JSON.stringify(obj))}
 if(req.headers.host!==host)return send(403,{})
 const reqPath=req.url.split('?')[0]
 if(reqPath==='/'&&req.method==='GET'){res.writeHead(200,{'Content-Type':'text/html;charset=utf-8'});return res.end(page)}
 if(req.headers.authorization!=='Bearer '+token)return send(403,{})
 try{
 if(req.method==='POST'&&req.headers.origin==='http://'+host){
 const runCheck=reqPath.match(/^\/shadow\/(\d+)$/)
 if(runCheck){
 const item=proposal(+runCheck[1])
 scan()
 if(!item||db.prepare('SELECT body FROM state WHERE file=?').get(item.file)?.body!==item.old)throw Error('Proposal is stale.')
 return send(200,await guard.test(item))
 }
 const aiRoute=reqPath.match(/^\/(preview|review)\/(event|proposal)\/(\d+)$/)
 if(aiRoute){
 const proposed=aiRoute[2]==='proposal'
 const item=(proposed?proposal:event)(+aiRoute[3])
 if(!item||proposed&&item.status!=='Pending')throw Error('Change unavailable')
 return send(200,await require('./ai.cjs')[aiRoute[1]](item,proposed))
 }
 if(reqPath==='/submit'){
 let raw='';req.setEncoding('utf8')
 for await(const part of req){raw+=part;if(raw.length>2000000)throw Error('Proposal too large')}
 return send(200,{id:submit(JSON.parse(raw))})
 }
 const decision=reqPath.match(/^\/(approve|reject)\/(\d+)$/)
 if(decision){decide(+decision[2],decision[1]==='approve');return send(200,{ok:true})}
 }
 const pictures=reqPath.match(/^\/pictures\/(\d+)$/)
 if(pictures&&req.method==='GET'){
 const q=proposal(+pictures[1])
 return send(200,q?.status==='Pending'?guard.pictures(q):[])
 }
 const check=reqPath.match(/^\/guard\/(\d+)$/)
 if(check&&req.method==='GET'){
 const q=proposal(+check[1])
 if(q?.status!=='Pending')return send(409,{error:'This proposal has been resolved.'})
 return send(200,guard.info(q))
 }
 const detail=reqPath.match(/^\/proposal\/(\d+)$/)
 if(detail){const q=proposal(+detail[1]);return send(200,{...analyse(q),guard:guard.info(q)})}
 if(reqPath==='/state'&&req.method==='GET')return send(200,{root,run,count,ignored,warning,guarded:guard.enabled,queue:db.prepare("SELECT id,file,agent,status FROM proposals WHERE status='Pending' ORDER BY id DESC").all(),events:summary()})
 const m=reqPath.match(/^\/(event|restore)\/(\d+)$/)
 if(m&&m[1]==='event'&&req.method==='GET')return send(200,analyse(event(+m[2])))
 if(m&&m[1]==='restore'&&req.method==='POST'&&req.headers.origin==='http://'+host){restore(+m[2]);return send(200,{ok:true})}
 send(404,{})
 }catch(e){send(409,{error:e.message})}
 }
 const timer=setInterval(()=>{try{scan()}catch(e){warning=e.message}},2000)
 function close(){clearInterval(timer);try{db.close()}catch{}}
 if(options.listen===false){
 return Promise.resolve({url:host?'http://'+host+'/#'+token:'',handler,setHost(h){host=h},close,scan,dir})
 }
 const server=http.createServer(handler)
 server.on('close',close)
 return new Promise(resolve=>server.listen(0,'127.0.0.1',()=>{
 host='127.0.0.1:'+server.address().port
 resolve({url:'http://'+host+'/#'+token,server,close,scan,dir})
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

const page=fs.readFileSync(path.join(__dirname,'dashboard.html'),'utf8')
