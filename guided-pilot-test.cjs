// Run against a disposable clone with the three Mandir pilot refs from the replay bundle.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const {execFileSync} = require('node:child_process')
const {chromium} = require('playwright-core')
const {startHub} = require('./hub.cjs')

async function verify(folder){
  if(!folder)throw Error('Supply the Mandir Studio pilot clone folder.')
  const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'undoai-guided-test-'))
  const initial=path.join(tmp,'first-app')
  fs.mkdirSync(initial)
  const git=(...args)=>execFileSync('git',args,{cwd:initial,stdio:'ignore'})
  git('init','-q')
  git('-c','user.name=Test','-c','user.email=test@localhost','commit','-qm','First','--allow-empty')
  fs.writeFileSync(path.join(initial,'pending.txt'),'unsaved journey')
  const hub=await startHub({storage:tmp})
  const browser=await chromium.launch({channel:'chrome'})
  try{
    const page=await browser.newPage()
    const errors=[]
    page.on('pageerror',e=>errors.push(e.message))
    await page.goto(hub.url)
    await page.locator('#pathEntry summary').click()
    async function open(dir){
      await page.locator('#folderPath').fill(dir)
      await page.getByRole('button',{name:'Open folder'}).click()
    }
    await open(initial)
    await page.getByText(/first commit has no previous version/i).waitFor()
    await page.getByText(/latest edits haven’t been committed/i).waitFor()
    git('-c','user.name=Test','-c','user.email=test@localhost','commit','-qm','Another','--allow-empty')
    await open(initial)
    await page.getByText(/needs a committed Playwright/i).waitFor()
    await open(folder)
    await page.getByRole('button',{name:'Continue with '+path.basename(folder)}).waitFor()
    await page.locator('#refs').locator('..').locator('summary').click()
    async function select(base,candidate){
      await page.locator('#baseline').fill(base)
      await page.locator('#candidate').fill(candidate)
      const done=page.waitForResponse(r=>r.url().endsWith('/api/check/select'))
      await page.getByRole('button',{name:'Update comparison'}).click()
      await done
      await page.locator('#titles').getByText(/site owner content signal/).waitFor()
    }
    async function compare(headline){
      await page.locator('#runJourney').click()
      await page.getByRole('heading',{name:headline,exact:true}).waitFor({timeout:240000})
      console.log(headline,await page.locator('#checkedTitles').innerText())
    }
    await select('pilot-working','pilot-regression')
    await compare('Your change broke a check')
    assert.match(await page.locator('#outcomeText').innerText(),/Content-Signal/)
    await select('pilot-working','pilot-fixed')
    await compare('Your change passed these checks')
    await select('pilot-regression','pilot-fixed')
    await compare('UndoAI couldn’t finish this check')
    await select('pilot-working','pilot-fixed')
    await page.locator('#runJourney').click()
    await page.getByRole('button',{name:'Cancel check'}).click()
    await page.getByText('Check cancelled. You can run it again.').waitFor({timeout:60000})
    await page.reload()
    await page.getByRole('button',{name:'Continue with '+path.basename(folder)}).click()
    await page.locator('#projectName').getByText(path.basename(folder),{exact:true}).waitFor()
    assert.deepEqual(errors,[])
    console.log('PASS first commit, dirty folder, missing setup, historical regression and fix, incomplete, cancellation and recent project')
  }finally{await browser.close();await hub.close()}
}
verify(process.argv[2]).catch(err=>{console.error(err);process.exitCode=1})
