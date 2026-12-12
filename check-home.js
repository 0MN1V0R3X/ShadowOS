let selectedProject, running=false
const postCheck=(action,data={})=>api('/api/check/'+action,'POST',data)
const notice=text=>{$('checkMsg').textContent=text}
function handler(fn){return async event=>{event?.preventDefault();try{await fn()}catch(error){notice(error.message)}}}
function listTitles(container,titles){container.replaceChildren(...titles.map(title=>{const li=document.createElement('li');li.textContent=title;return li}))}
function updateFile(){
  const file=selectedProject?.files.find(f=>f.name===$('journeyFile').value)
  listTitles($('titles'),file?.titles.length?file.titles:['All checks in this file run together.'])
  $('draftCode').hidden=true
}
function updateHomeButton(){
  const recent=state.recent?.[0]
  $('chooseApp').textContent=recent?'Continue with '+recent.label:'Choose my app'
  $('otherApp').hidden=!recent
}
async function selectApp(folder,baseline,candidate){
  if(running)return
  const p=await postCheck('select',{folder,baseline,candidate})
  selectedProject=p
  $('folderPath').value=folder
  $('projectPanel').hidden=false
  $('projectName').textContent=folder.split(/[\\/]/).filter(Boolean).pop()
  $('comparisonLabel').textContent=p.base && p.head?'Comparing '+p.head.slice(0,7)+' against '+p.base.slice(0,7)+(p.candidate==='HEAD'&&p.baseline==='HEAD^'?' · your latest commit against the previous one.':'.'):'Choose the two versions to check.'
  $('dirtyNote').textContent=p.dirty?'Your latest edits haven’t been committed and won’t be included.':''
  $('setupIssue').textContent=p.issue || ''
  $('baseline').value=p.baseline || ''
  $('candidate').value=p.candidate
  $('journeys').hidden=!p.files.length
  $('runJourney').disabled=Boolean(p.issue)
  $('journeyFile').replaceChildren(...p.files.map(f=>new Option(f.name,f.name)))
  updateFile()
  $('outcome').hidden=true
  if(p.root){state.recent=[{path:folder,label:$('projectName').textContent},...(state.recent || []).filter(x=>x.path!==folder)];updateHomeButton()}
  notice('')
}
async function pickApp(){
  const {folder}=await api('/api/pick-folder','POST',{})
  if(folder)await selectApp(folder)
}
$('chooseApp').onclick=handler(()=>state.recent?.length?selectApp(state.recent[0].path):pickApp())
$('otherApp').onclick=handler(pickApp)
$('folderForm').onsubmit=handler(()=>selectApp($('folderPath').value.trim()))
$('refs').onsubmit=handler(()=>selectApp(selectedProject.folder,$('baseline').value,$('candidate').value))
$('journeyFile').onchange=updateFile
$('draftJourney').onclick=handler(async()=>{
  $('draftJourney').disabled=true
  try{
    notice('Drafting your check…')
    const r=await postCheck('draft',{file:$('journeyFile').value,instruction:$('draftInput').value})
    $('draftCode').textContent=r.code;$('draftCode').hidden=false
    notice('Review this draft, save it next to the example, and include the same check in both revisions.')
  }finally{$('draftJourney').disabled=false}
})
function renderJob(job){
  if(job.phase==='Idle')return
  $('outcome').hidden=false
  const r=job.result
  running=!r
  for(const id of ['projectPanel','pathEntry'])$(id).inert=running
  $('chooseApp').disabled=running;$('otherApp').disabled=running
  $('stopCheck').hidden=!running;$('seeEvidence').hidden=!r?.evidence;$('technical').hidden=!r
  $('outcomeTitle').textContent=r?({passed:'Your change passed these checks',regression:'Your change broke a check',inconclusive:'UndoAI couldn’t finish this check'}[r.verdict]):job.phase
  const rows=r?.candidateTests || r?.baseTests || []
  listTitles($('checkedTitles'),rows.map(row=>JSON.parse(row.id).at(-1)+' · '+({pass:'Passed',assertion:'Failed',inconclusive:'Incomplete'}[row.state])))
  const reason=(r?.reason || '').replace(/\x1b\[[0-9;]*m/g,'')
  const expected=reason.match(/^\s*Expected(?: string| substring)?:\s*(.+)$/im)
  const received=reason.match(/^\s*Received(?: string)?:\s*(.+)$/im)
  let message=''
  if(r?.verdict==='regression')message=expected && received?'The check expected '+expected[1]+' and observed '+received[1]+'.':reason.split(/\n\s*>\s*\d/)[0].slice(0,1800)
  const missing=reason.match(/^[-] (?!Expected (?:substring|string)\s*-)([^\n]+)$/m)
  if(r?.verdict==='regression' && missing && /Expected substring/.test(reason))message='The page should include “'+missing[1]+'”. That text was missing after the change.'
  if(r?.verdict==='inconclusive')message=reason==='Interrupted'?'Check cancelled. You can run it again.':reason.split('\n')[0]+' '+(/baseline|input|changed/i.test(reason)?'Choose a working earlier version with the same check.':/ci failed|lockfile/.test(reason)?'Verify that npm ci succeeds in this revision.':'Open the run details to find the failing step.')
  $('outcomeText').textContent=message
  $('runDetails').textContent=r?JSON.stringify(r,null,2):''
}
async function followJob(){
  let job=await postCheck('status')
  renderJob(job)
  while(running){await new Promise(resolve=>setTimeout(resolve,500));job=await postCheck('status');renderJob(job)}
}
$('runJourney').onclick=handler(async()=>{
  if(running)return
  renderJob(await postCheck('run',{file:$('journeyFile').value}))
  await followJob()
})
$('stopCheck').onclick=handler(()=>postCheck('cancel'))
$('seeEvidence').onclick=handler(async()=>notice('Evidence folder: '+(await postCheck('evidence')).folder))
