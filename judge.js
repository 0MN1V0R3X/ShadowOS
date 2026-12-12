const el = id => document.getElementById(id)
const buttons = document.querySelectorAll('button')
let token = sessionStorage.getItem('demo') || ''
async function run(id) {
  buttons.forEach(button=>button.disabled=true)
  el('status').textContent = 'Running '+el(id).textContent+'…'
  el('result').textContent = ''
  if (['generate','reset','apply'].includes(id)) el('apply').hidden = true
  try {
    const response = await fetch('/'+id,{method:'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},
      body:JSON.stringify({provider:el('provider').value,text:el('text').value})})
    const data = await response.json()
    if (!response.ok) throw Error(data.error || 'Request failed')
    if (data.token) {
      sessionStorage.setItem('demo',token=data.token)
      el('provider').options[1].disabled = !data.hosted
      const old = data.before.split('\n')
      el('diff').textContent = data.bad.split('\n').map((line,i)=>line===old[i]?'':'− '+old[i]+'\n+ '+line).filter(Boolean).join('\n')
    }
    if (data.draft) el('apply').hidden = false
    el('status').textContent = data.rows ? (data.passed?'Passed · ready for review':'Blocked · checks failed') : el(id).textContent+' · complete'
    el('result').textContent = data.rows ? ['Check                       Baseline → Proposal   / Expected',...data.rows.map(t=>
      (t.pass?'✓ ':'✕ ')+t.name.padEnd(26)+(t.base.value??t.base.error)+' → '+(t.next.value??t.next.error)+' / '+t.expect)].join('\n') : data.message || 'Temporary workspace ready. Start with Test regression.'
  } catch(error) {
    el('status').textContent = 'Action unavailable'
    el('result').textContent = error.message
  } finally { buttons.forEach(button=>button.disabled=false) }
}
buttons.forEach(button=>button.onclick=()=>run(button.id))
run('reset')
