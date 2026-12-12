const assert = require('node:assert/strict')
const path = require('node:path')
const {chat} = require('./ai-provider.cjs')
const generate = require('./intent-generate.cjs')
const review = require('./ai.cjs').review
const draft = require('./playwright-draft.cjs')
const project = path.join(__dirname,'store')
async function test() {
  const model = process.env.UNDOAI_MODEL || 'granite4.2:8b'
  process.env.GEMINI_API_KEY='mock-test-key'
  process.env.UNDOAI_GEMINI_FALLBACK='1'
  let mode='local', answer, googleCalls=0
  global.fetch = async (url,options) => {
    if (url.startsWith('http://127.0.0.1:11434/')) {
      assert.equal(options.headers?.['x-goog-api-key'],undefined)
      if (mode==='offline') throw TypeError('connection refused')
      if (url.endsWith('/tags')) return Response.json({models:[{name:model,size:1}]})
      if (mode==='busy') return new Response(null,{status:503})
      if (mode==='invalid') return new Response(null,{status:400})
      return Response.json({message:{content:'{}'}})
    }
    assert.ok(url.startsWith('https://generativelanguage.googleapis.com/v1beta/models/'))
    assert.equal(options.headers['x-goog-api-key'],'mock-test-key')
    assert.equal(options.redirect,'error')
    const body=JSON.parse(options.body)
    assert.equal(body.generationConfig.responseMimeType,'application/json')
    assert.ok(body.contents[0].parts[0].text)
    googleCalls++
    return Response.json({candidates:[{finishReason:'STOP',content:{parts:[{text:JSON.stringify(answer)}]}}]})
  }
  const data={model,messages:[{role:'system',content:'Return JSON'},{role:'user',content:'Test'}]}
  assert.equal((await chat(data)).model,model)
  mode='invalid'
  await assert.rejects(chat(data),/400/)
  assert.equal(googleCalls,0)
  mode='offline'
  answer={change:'Changed',impact:'Pricing',recommendation:'Reject',reason:'Incorrect total',test:'Check receipt'}
  assert.equal((await review({file:'price.js',old:'1',body:'0'},true)).recommendation,'Reject')
  answer={tests:[{name:'Receipt',at:8,selector:'#paid',read:'visible',expect:true,preserve:true}]}
  assert.ok((await generate(project,'Keep receipt visible')).tests.some(t=>t.name==='Receipt'))
  mode='busy'
  answer={code:'test draft'}
  assert.equal(await draft(project,'receipt.js','Verify receipt'),'test draft')
  assert.equal(googleCalls,3)
  await generate(project,'After step 8, keep #paid visible at true')
  process.env.UNDOAI_GEMINI_FALLBACK='0'
  await assert.rejects(chat(data),/Local AI unavailable/)
  assert.equal(googleCalls,3)
  console.log('PASS local preference, fallback on outage and overload, all three AI features, disabled fallback and offline rules')
}
test().catch(error=>{console.error(error);process.exitCode=1})
