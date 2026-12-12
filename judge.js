const el = id => document.getElementById(id)
const buttons = document.querySelectorAll('main > header button, section button, details button')
let token = sessionStorage.getItem('demo') || ''
let step = 'reset'
let versions, broken
function show(action,title,button) {
  step = action
  el('status').textContent = title
  el('next').textContent = button
}
function code(id,source) {
  const lines = source.split(/\r?\n/)
  el(id).replaceChildren()
  for (let i=3; i<=8; i++) {
    const row = document.createElement('span')
    const number = document.createElement('em')
    number.textContent = i+1
    row.append(number,lines[i].slice(2))
    if (i===5) row.className = lines[i].includes('amount - amount') ? 'bug' : 'ok'
    if (i===7 && lines[i].includes('#087c69')) row.className = 'ok'
    el(id).append(row)
  }
}
function price(target,value) {
  target.replaceChildren()
  if (value?.startsWith('Ħ')) {
    const mark = document.createElement('span')
    mark.className = 'cur'
    mark.textContent = 'Ħ'
    target.append(mark,value.slice(1))
  } else target.textContent = value ?? '—'
}
function render(report,version,label,heading) {
  const receipt = report.rows.find(row=>row.selector==='#paid')
  price(el('original'),receipt?.base.value)
  price(el('price'),(version==='before'?receipt?.base:receipt?.next)?.value)
  el('label').textContent = label
  el('heading').textContent = heading
  el('preview').classList.toggle('error',version!=='before' && !report.passed)
  for (const [index,id] of ['left','right'].entries()) {
    el(id).src = 'data:image/jpeg;base64,'+report.screens[version==='before'?0:index]
    el(id).hidden = false
  }
  code('source',versions.before)
  code('change',versions[version])
}
async function request(id) {
  const response = await fetch('/'+id,{method:'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},
    body:JSON.stringify({provider:el('provider').value,text:el('text').value})})
  const data = await response.json()
  if (!response.ok) throw Error(data.error || 'Request failed')
  return data
}
async function run(id) {
  buttons.forEach(button=>button.disabled=true)
  const previous = el('status').textContent
  el('status').textContent = ['reset','apply','good'].includes(id) ? 'Running both checkouts…' : 'One moment…'
  el('result').textContent = ''
  if (['generate','reset','apply'].includes(id)) el('apply').hidden = true
  try {
    let data = await request(id)
    if (id==='reset') {
      versions = data
      sessionStorage.setItem('demo',token=data.token)
      el('provider').options[1].disabled = !data.hosted
    }
    if (id==='reset'||id==='apply') data = await request('bad')
    if (data.rows) {
      el('checks').textContent = data.rows.map(row=>
        (row.pass?'✓ ':'✕ ')+row.name+'   '+(row.base.value??row.base.error)+' → '+(row.next.value??row.next.error)).join('\n')
      if (id==='good') {
        render(data,'good','Fixed checkout','Corrected code')
        if (data.passed) show('inject','The button is green. The price is right.','Try undoing a saved bug →')
        else show('reset','Some checks still failed. See details below.','Start over')
      } else {
        broken = data
        render(data,'bad','AI’s checkout','AI’s code')
        if (!data.passed && el('price').textContent==='Ħ0')
          show('good','UndoAI caught a free checkout.','Try the fix →')
        else show('reset','Check the results below.','Start over')
      }
    } else if (id==='inject') {
      render(broken,'bad','Saved pricing preview','Saved code')
      show('restore','Two edits saved. Can we undo just the price bug?','Undo pricing change →')
    } else if (id==='restore') {
      render(broken,'before','Original pricing preview','Restored code')
      show('reset','Pricing restored. The separate header edit survived.','Play again')
    } else {
      el('status').textContent = previous
      el('result').textContent = data.message
      if (data.draft) el('apply').hidden = false
    }
  } catch(error) {
    show('reset',error.message,'Start over')
    el('result').textContent = error.message
  } finally { buttons.forEach(button=>button.disabled=false) }
}
for (const image of [el('left'),el('right')]) {
  image.onclick = ()=>{
    el('zoom').src = image.src
    document.querySelector('dialog').showModal()
  }
  image.onkeydown = event=>{if(event.key==='Enter') image.click()}
}
el('zoom').onclick = ()=>document.querySelector('dialog').close()
buttons.forEach(button=>button.onclick=()=>run(button.id==='next'?step:button.id))
run('reset')
