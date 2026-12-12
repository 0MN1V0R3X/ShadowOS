const fs = require('node:fs')
const path = require('node:path')
const assert = require('node:assert/strict')
const generate = require('./intent-generate.cjs')

;(async () => {
  const {app, api} = await require('./app-demo.cjs')(async root => {

    const file = path.join(root, '.undoai-intent.json')
    const spec = JSON.parse(fs.readFileSync(file))
    spec.tests = []
    fs.writeFileSync(file, JSON.stringify(spec))
    const instruction = 'After step 8, keep #paid text at Ħ750'
    const draft = await generate(root, instruction)
    assert.equal(JSON.parse(fs.readFileSync(file)).tests.length, 0)
    fs.writeFileSync(file, JSON.stringify(draft))
    assert.deepEqual(await generate(root, instruction), draft)
    await assert.rejects(generate(root, instruction.replace('750', '850')), /Conflicting/)
  })
  try {
    assert.equal((await api('shadow/2')).data.report.passed, false)
    assert.equal((await api('approve/2')).status, 409)
    assert.equal((await api('shadow/1')).data.report.passed, true)
    console.log('Generated receipt check blocked the regression and passed the correction.')
  } finally { app.server.close() }
})().catch(error => { console.error(error); process.exitCode = 1 })

