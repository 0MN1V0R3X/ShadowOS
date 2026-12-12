const fs = require('node:fs')
const path = require('node:path')
const config = path.join(__dirname, '.env')
if (fs.existsSync(config)) process.loadEnvFile(config)

function enabled() {
  return process.env.UNDOAI_GEMINI_FALLBACK === '1' && Boolean(process.env.GEMINI_API_KEY?.trim())
}

async function chat(data) {
  const endpoint = 'http://127.0.0.1:11434/api/'
  let response
  try {
    const tags = await fetch(endpoint+'tags',{redirect:'error',signal:AbortSignal.timeout(3000)})
    if (tags.ok) {
      const installed = (await tags.json()).models.find(m => m.name === data.model)
      if (installed?.size && !installed.remote_host && !installed.remote_model && !/cloud/i.test(data.model)) {
        response = await fetch(endpoint+'chat',{method:'POST',redirect:'error',signal:AbortSignal.timeout(180000),headers:{'Content-Type':'application/json'},body:JSON.stringify(data)})
      }
    }
  } catch (error) {
    if (!(error instanceof TypeError) && error.name !== 'TimeoutError') throw error
  }
  if (response?.ok) return {...await response.json(),model:data.model}
  if (response && response.status < 500 && ![404,408,429].includes(response.status))
    throw Error('Ollama rejected the request (HTTP '+response.status+').')
  if (!enabled()) throw Error('Local AI unavailable. To enable Gemini, configure GEMINI_API_KEY and UNDOAI_GEMINI_FALLBACK=1.')
  const model = process.env.UNDOAI_GEMINI_MODEL || 'gemini-3.5-flash-lite'
  if (!/^[a-zA-Z0-9._-]+$/.test(model)) throw Error('Invalid Gemini model identifier.')
  const generationConfig = {responseMimeType:'application/json'}
  if (typeof data.format === 'object') generationConfig.responseJsonSchema = data.format
  const hosted = await fetch('https://generativelanguage.googleapis.com/v1beta/models/'+model+':generateContent',{
    method:'POST',redirect:'error',signal:AbortSignal.timeout(90000),
    headers:{'Content-Type':'application/json','x-goog-api-key':process.env.GEMINI_API_KEY},
    body:JSON.stringify({systemInstruction:{parts:[{text:data.messages[0].content}]},contents:[{role:'user',parts:[{text:data.messages[1].content}]}],generationConfig})
  }).catch(()=>{throw Error('Could not reach Gemini. Check connectivity and retry.')})
  if (!hosted.ok) throw Error('Gemini returned HTTP '+hosted.status+'. Check key, model access and quota.')
  const candidate = (await hosted.json()).candidates?.[0]
  const content = candidate?.content?.parts?.filter(p=>!p.thought).map(p=>p.text || '').join('')
  if (!content || candidate.finishReason !== 'STOP') throw Error('Gemini did not return a complete answer.')
  return {model,message:{content}}
}
module.exports = {chat,enabled}
