const fs = require('node:fs')
const path = require('node:path')
const http = require('node:http')
const crypto = require('node:crypto')
const demo = require('./app-demo.cjs')
const generate = require('./intent-generate.cjs')
const ai = require('./ai.cjs')

async function dispose(work) {
  if (!work) return
  if (work.app.close && !work.app.server) work.app.close()
  else if (work.app.server) await new Promise(resolve => work.app.server.close(resolve))
  const dir = path.dirname(work.root)
  if (path.dirname(dir) === require('node:os').tmpdir() && path.basename(dir).startsWith('undoai-store-'))
    fs.rmSync(dir, {recursive:true, force:true, maxRetries:3})
}

async function featherless(prompt, input) {
  if (!hosted) throw Error('Set FEATHERLESS_API_KEY and FEATHERLESS_MODEL to enable hosted inference.')
  const response = await fetch('https://api.featherless.ai/v1/chat/completions', {
    method:'POST', redirect:'error', signal:AbortSignal.timeout(45000),
    headers:{authorization:'Bearer ' + process.env.FEATHERLESS_API_KEY,'content-type':'application/json'},
    body:JSON.stringify({model:process.env.FEATHERLESS_MODEL, temperature:0, max_tokens:600,
      messages:[{role:'system',content:prompt},{role:'user',content:JSON.stringify(input)}]})
  })
  if (!response.ok) throw Error('Featherless HTTP ' + response.status)
  const answer = (await response.json()).choices?.[0]?.message?.content
  if (!answer?.trim()) throw Error('Empty model response')
  return answer
}

async function action(session, route, input) {
  const work = session.work
  const {app,api,root,file,before,bad,good} = work
  const price = path.join(root,file)
  const style = path.join(root,'shop.css')
  if (route === '/inject') {
    if (session.event) throw Error('Restore or reset first.')
    fs.appendFileSync(style,'\nheader { letter-spacing: 1px; }\n')
    fs.writeFileSync(price,bad)
    app.scan()
    const state = await api('state',undefined,'GET')
    session.event = state.data.events.find(e => e.file === file).id
    return {message:'Injected pricing regression and updated shop.css.'}
  }
  if (route === '/restore') {
    if (!session.event) throw Error('Inject first.')
    const css = fs.readFileSync(style,'utf8')
    const result = await api('restore/'+session.event)
    if (result.status !== 200 || fs.readFileSync(price,'utf8') !== before || css !== fs.readFileSync(style,'utf8'))
      throw Error('Restore verification failed. Reset this demo.')
    session.event = null
    return {message:'Verified pricing.js restored. The shop.css edit is still present.'}
  }
  if (route === '/review') {
    const change = {file,old:before,body:bad}
    if (input.provider === 'hosted')
      return {message:await featherless('Review the proposed code. Explain the pricing impact, give a test and recommend approve or reject.',ai.preview(change,true).input)}
    const result = await ai.review(change,true)
    return {message:[result.model,result.recommendation,result.change,result.impact,result.test].join('\n')}
  }
  if (route === '/generate') {
    const text = input.text?.trim()
    if (!text || text.length > 500) throw Error('Enter up to 500 characters.')
    let spec
    if (input.provider === 'hosted') {
      const answer = await featherless('Return only one line formatted After step N, keep #id text at VALUE or After step N, expect #id text to be VALUE. Use the exact requested text. N counts completed actions. Return UNKNOWN if ambiguous.',{text,steps:work.contract.steps,pages:['index.html','receipt.html'].map(name=>fs.readFileSync(path.join(root,name),'utf8'))})
      if (!/^After step \d+, (keep|expect) #[\w-]+ text (at|to be) [^\r\n]+$/i.test(answer.trim())) throw Error('Specify a precise text expectation.')
      spec = await generate(root,answer.trim())
    } else {
      spec = await generate(root,text)
    }
    const extra = spec.tests.slice(work.contract.tests.length)
    if (!extra.length) return {message:'Already covered by the active checks.'}
    if (extra.some(t=>!/^#[\w-]+$/.test(t.selector))) throw Error('Use a single element ID per check.')
    session.draft = spec
    return {message:JSON.stringify(extra,null,2),draft:true}
  }
  if (session.event) throw Error('Restore pricing.js before testing proposals.')
  if (route === '/apply' && session.draft) {
    const spec = session.draft
    session.work = await demo(dir=>fs.writeFileSync(path.join(dir,'.undoai-intent.json'),JSON.stringify(spec)))
    session.draft = null
    await dispose(work)
    return {message:'Checks activated in a fresh demo workspace.'}
  }
  if (route === '/bad' || route === '/good') {
    const result = await api(route === '/bad'?'shadow/2':'shadow/1')
    if (!result.data.report) throw Error(result.data.error)
    const pictures = await api(route === '/bad' ? 'pictures/2' : 'pictures/1', undefined, 'GET')
    const screens = pictures.data.map(side => side.find(shot => shot.at === 6)?.data)
    if (screens.length !== 2 || screens.some(screen => !screen)) throw Error('Checkout preview unavailable. Try again.')
    return {...result.data.report, screens}
  }
  throw Error('Unknown action')
}

function createJudge(options = {}) {
  const sessions = new Map()
  const hosted = Boolean(process.env.FEATHERLESS_API_KEY && process.env.FEATHERLESS_MODEL)
  let budget = 12
  let origin = options.origin || ''
  const budgetTimer = setInterval(() => { budget = 12 }, 60000)
  budgetTimer.unref()
  const expiryTimer = setInterval(async () => {
    for (const [key, session] of sessions) {
      if (!session.busy && Date.now() - session.last > 900000) {
        sessions.delete(key)
        await dispose(session.work).catch(console.error)
      }
    }
  }, 30000)
  expiryTimer.unref()
  const csp = options.embedded
    ? "default-src 'none'; script-src 'self'; style-src 'self'; img-src data:; connect-src 'self'; frame-ancestors 'self'; base-uri 'none'; form-action 'none'"
    : "default-src 'none'; script-src 'self'; style-src 'self'; img-src data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'"
  const files = new Map([['/',['judge.html','text/html']],['/judge.js',['judge.js','text/javascript']],['/judge.css',['judge.css','text/css']]])
  async function handler(req,res){
    res.setHeader('Content-Security-Policy',csp)
    res.setHeader('X-Content-Type-Options','nosniff')
    res.setHeader('Referrer-Policy','no-referrer')
    res.setHeader('Cache-Control','no-store')
    const send = (status,data)=>{res.writeHead(status,{'Content-Type':'application/json'});res.end(JSON.stringify(data))}
    if ('http://'+req.headers.host !== origin) return send(403,{})
    const reqPath = req.url.split('?')[0]
    if (req.method === 'GET' && files.has(reqPath)) {
      const [name,type] = files.get(reqPath)
      res.writeHead(200,{'Content-Type':type+'; charset=utf-8'})
      return res.end(fs.readFileSync(path.join(__dirname,name)))
    }
    if (req.method !== 'POST' || req.headers.origin !== origin || req.headers['content-type'] !== 'application/json') return send(403,{})
    const key = req.headers.authorization?.slice(7)
    let session = sessions.get(key)
    if (session?.busy) return send(409,{error:'Wait for the current run.'})
    if (!session && reqPath !== '/reset') return send(401,{error:'Session expired. Reset to restart.'})
    if (!session && sessions.size >= 8) return send(429,{error:'Demo session limit reached.'})
    if (['/review','/generate','/bad','/good','/reset'].includes(reqPath) && --budget < 0) return send(429,{error:'Try again in one minute.'})
    const token = session ? key : crypto.randomUUID()
    session ||= {}
    sessions.set(token,session)
    session.busy = true
    try {
      let raw = ''
      req.setEncoding('utf8')
      for await (const chunk of req) {
        raw += chunk
        if (raw.length > 4096) return send(413,{error:'Request too large'})
      }
      if (reqPath === '/reset') {
        await dispose(session.work)
        session.work = await demo()
        session.event = session.draft = null
        const {before,bad,good} = session.work
        return send(200,{token,hosted,before,bad,good})
      }
      if (reqPath === '/generate') session.draft = null
      send(200,await action(session,reqPath,JSON.parse(raw)))
    } catch(error) {
      send(400,{error:error.message})
    } finally {
      session.busy = false
      session.last = Date.now()
    }
  }
  async function disposeAll() {
    clearInterval(budgetTimer)
    clearInterval(expiryTimer)
    for (const [key, session] of [...sessions]) {
      sessions.delete(key)
      await dispose(session.work).catch(() => {})
    }
  }
  return { handler, setOrigin(value) { origin = value }, disposeAll }
}
module.exports = createJudge
if (require.main === module) {
  const app = createJudge()
  const server = http.createServer(app.handler)
  server.listen(Number(process.env.PORT || 4277),'127.0.0.1',()=>{
    const origin = 'http://127.0.0.1:'+server.address().port
    app.setOrigin(origin)
    console.log(origin)
  })
}

