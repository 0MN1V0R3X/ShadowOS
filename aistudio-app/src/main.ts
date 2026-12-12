import './styles.css'
import {
  CHECK_PROJECTS,
  INITIAL_TIMELINE,
  BUGGY_PRICING_CODE,
  FIXED_PRICING_CODE,
  type CandidatePreset,
  type TimelineEntry
} from './scenarios'
import {
  DEFAULT_CHECKS,
  computeRiskFlags,
  evaluateStoreGate,
  formatFailureExplanation,
  normalizeCssColor,
  type GateEvaluation,
  type IntentCheck
} from './sim'
import {
  draftPlaywrightCheck,
  getActiveApiKey,
  hasBuiltInKey,
  reviewSnapshot,
  setSessionApiKey,
  synthesizeIntentCheck,
  type SupportedModel
} from './gemini'

function $<T extends HTMLElement = HTMLElement>(id: string): T {
  const el = document.getElementById(id)
  if (!el) throw new Error(`Missing element #${id}`)
  return el as T
}

let activeChecks: IntentCheck[] = [...DEFAULT_CHECKS]
let lastGate: GateEvaluation = evaluateStoreGate(BUGGY_PRICING_CODE, activeChecks)
let timelineEntries: TimelineEntry[] = INITIAL_TIMELINE.map((item) => ({ ...item }))
let selectedEntryId = timelineEntries[timelineEntries.length - 1].id
let activeRunAbort: AbortController | null = null

function currentModel(): SupportedModel {
  return ($<HTMLSelectElement>('modelSelect').value as SupportedModel) || 'gemini-3.5-flash-lite'
}

function updateKeyPill(): void {
  const hasKey = Boolean(getActiveApiKey())
  const dot = $('keyDot')
  const label = $('keyStatusText')
  dot.className = 'dot' + (hasKey ? '' : ' warn')
  if (hasBuiltInKey() && !sessionKeyActive()) {
    label.textContent = 'AI Studio Gemini ready'
  } else if (hasKey) {
    label.textContent = 'Session Gemini key active'
  } else {
    label.textContent = 'Offline rule mode (Set key)'
  }
}

let customKeyProvided = false
function sessionKeyActive(): boolean {
  return customKeyProvided
}

function showTab(tab: 'check' | 'shadow' | 'timeline' | 'architecture'): void {
  document.querySelectorAll<HTMLButtonElement>('.tab').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.tab === tab)
  })
  ;(['check', 'shadow', 'timeline', 'architecture'] as const).forEach((name) => {
    $(`view-${name}`).hidden = name !== tab
  })
}

function populateProjectView(): void {
  const id = $<HTMLSelectElement>('projectSelect').value
  const project = CHECK_PROJECTS[id]
  const dirty = $<HTMLInputElement>('dirtyToggle').checked
  const candSelect = $<HTMLSelectElement>('candidateScenario')
  const fileSelect = $<HTMLSelectElement>('journeyFileSelect')

  $('dirtyNote').hidden = !dirty
  $('checkOutcome').hidden = true
  $('draftOutput').hidden = true
  $('draftMsg').textContent = ''

  if (project.issue) {
    $('comparisonLabel').textContent = project.baselineSha
      ? `Baseline commit ${project.baselineSha}`
      : 'No earlier commit available yet.'
    $('setupIssue').textContent = project.issue
    $('setupIssue').hidden = false
    $('journeysSection').hidden = true
    candSelect.replaceChildren()
    fileSelect.replaceChildren()
    return
  }

  $('setupIssue').hidden = true
  $('journeysSection').hidden = false

  const prevVal = candSelect.value
  candSelect.replaceChildren(...project.presets.map((p) => new Option(p.label, p.id)))
  if (project.presets.some((p) => p.id === prevVal)) candSelect.value = prevVal

  fileSelect.replaceChildren(...project.files.map((f) => new Option(f.name, f.name)))
  updateComparisonCopy()
  updateJourneyFileList()
}

function selectedPreset(): CandidatePreset | undefined {
  const project = CHECK_PROJECTS[$<HTMLSelectElement>('projectSelect').value]
  const presetId = $<HTMLSelectElement>('candidateScenario').value
  return project.presets.find((p) => p.id === presetId) ?? project.presets[0]
}

function updateComparisonCopy(): void {
  const project = CHECK_PROJECTS[$<HTMLSelectElement>('projectSelect').value]
  if (project.issue) return
  const preset = selectedPreset()
  const baseRef = $<HTMLInputElement>('baselineInput').value.trim() || 'HEAD^'
  const candSha = preset?.candidateSha || 'HEAD'
  $('comparisonLabel').textContent =
    baseRef === 'HEAD^'
      ? `Comparing ${candSha} against ${project.baselineSha} · your latest commit against the previous one.`
      : `Comparing ${candSha} against ${baseRef}.`
}

function updateJourneyFileList(): void {
  const project = CHECK_PROJECTS[$<HTMLSelectElement>('projectSelect').value]
  const fileName = $<HTMLSelectElement>('journeyFileSelect').value
  const file = project.files.find((f) => f.name === fileName) ?? project.files[0]
  const ul = $('journeyTitles')
  if (!file) {
    ul.replaceChildren()
    return
  }
  ul.replaceChildren(
    ...file.titles.map((title) => {
      const li = document.createElement('li')
      li.textContent = title
      return li
    })
  )
}

async function runSimulatedCheck(): Promise<void> {
  if (activeRunAbort) return
  const project = CHECK_PROJECTS[$<HTMLSelectElement>('projectSelect').value]
  const preset = selectedPreset()
  if (!preset || project.issue) return

  activeRunAbort = new AbortController()
  const signal = activeRunAbort.signal
  $('runCheckBtn').setAttribute('disabled', 'true')
  $('cancelCheckBtn').hidden = false
  $('checkOutcome').hidden = false
  $('technicalDetails').hidden = true
  $('outcomeTests').replaceChildren()
  $('outcomeExplanation').textContent = ''

  const waitPhase = (ms: number) =>
    new Promise<void>((resolve, reject) => {
      const t = setTimeout(resolve, ms)
      signal.addEventListener(
        'abort',
        () => {
          clearTimeout(t)
          reject(new Error('Interrupted'))
        },
        { once: true }
      )
    })

  try {
    for (const phase of ['Preparing copies', 'Checking the earlier version', 'Checking your change']) {
      $('outcomeHeadline').textContent = phase
      $('outcomePhase').textContent = 'RUNNING'
      await waitPhase(480)
    }

    const headlines: Record<CandidatePreset['verdict'], string> = {
      passed: 'Your change passed these checks',
      regression: 'Your change broke a check',
      inconclusive: 'UndoAI couldn’t finish this check'
    }
    $('outcomeHeadline').textContent = headlines[preset.verdict]
    $('outcomePhase').textContent = preset.verdict.toUpperCase()
    $('outcomeTests').replaceChildren(
      ...preset.tests.map((t) => {
        const li = document.createElement('li')
        const stateText = { pass: 'Passed', assertion: 'Failed', inconclusive: 'Incomplete' }[t.state]
        li.textContent = `${t.title} · ${stateText}`
        return li
      })
    )

    if (preset.verdict === 'regression' && preset.reason) {
      $('outcomeExplanation').textContent = formatFailureExplanation(preset.reason)
    } else if (preset.verdict === 'inconclusive' && preset.reason) {
      $('outcomeExplanation').textContent = `${preset.reason} Select revisions with shared test files to re-run.`
    } else {
      $('outcomeExplanation').textContent = 'All exercised journeys matched the baseline behavior.'
    }

    $('technicalDetails').hidden = false
    $('technicalJson').textContent = JSON.stringify(
      {
        project: project.label,
        base: project.baselineSha,
        candidate: preset.candidateSha,
        verdict: preset.verdict,
        reason: preset.reason ?? null,
        tests: preset.tests
      },
      null,
      2
    )
  } catch {
    $('outcomeHeadline').textContent = 'UndoAI couldn’t finish this check'
    $('outcomePhase').textContent = 'CANCELLED'
    $('outcomeExplanation').textContent = 'Check cancelled. You can run it again.'
    $('technicalDetails').hidden = false
    $('technicalJson').textContent = JSON.stringify({ verdict: 'inconclusive', reason: 'Interrupted' }, null, 2)
  } finally {
    activeRunAbort = null
    $('runCheckBtn').removeAttribute('disabled')
    $('cancelCheckBtn').hidden = true
  }
}

function setSymbolMoney(el: HTMLElement, amount: number, negative = false): void {
  const sym = document.createElement('span')
  sym.className = 'sym'
  sym.textContent = '⦻'
  const prefix = negative ? document.createTextNode('−') : document.createTextNode('')
  const num = document.createTextNode(String(amount))
  el.replaceChildren(prefix, sym, num)
}

function renderShadowGate(): void {
  const code = $<HTMLTextAreaElement>('pricingEditor').value
  lastGate = evaluateStoreGate(code, activeChecks)

  setSymbolMoney($('baseSaving'), lastGate.baseSummary.discount, lastGate.baseSummary.discount > 0)
  setSymbolMoney($('baseTotal'), lastGate.baseSummary.total)
  $<HTMLButtonElement>('basePayBtn').style.backgroundColor = normalizeCssColor(lastGate.baseSummary.color)

  setSymbolMoney($('candSaving'), lastGate.candSummary.discount, lastGate.candSummary.discount > 0)
  setSymbolMoney($('candTotal'), lastGate.candSummary.total)
  $<HTMLButtonElement>('candPayBtn').style.backgroundColor = normalizeCssColor(lastGate.candSummary.color)

  $('shadowScoreText').textContent = `${lastGate.passedCount} / ${lastGate.rows.length}`
  $('shadowVerdictTag').textContent = lastGate.passed ? 'APPROVED · PASS' : 'BLOCKED · FAILED'

  const body = $('shadowChecksBody')
  body.replaceChildren(
    ...lastGate.rows.map((r) => {
      const tr = document.createElement('tr')
      const cells = [r.name, `Step ${r.at}`, r.baseValue, r.candValue, r.pass ? 'Pass' : 'Fail']
      cells.forEach((val, idx) => {
        const td = document.createElement('td')
        td.textContent = val
        if (idx === 4) td.className = r.pass ? 'gate-pass' : 'gate-fail'
        tr.appendChild(td)
      })
      return tr
    })
  )

  updateTimelineSelectionUI()
}

function renderTimeline(): void {
  const filter = $<HTMLSelectElement>('eventFilter').value
  const visible = timelineEntries.filter((e) => {
    if (filter === 'proposal') return e.kind === 'Proposal'
    if (filter === 'flagged') return computeRiskFlags(e).length > 0
    return true
  })

  if (!visible.some((e) => e.id === selectedEntryId) && visible.length) {
    selectedEntryId = visible[visible.length - 1].id
  }

  const rail = $('timelineRail')
  rail.replaceChildren(
    ...timelineEntries.map((e, i) => {
      const btn = document.createElement('button')
      btn.type = 'button'
      const flags = computeRiskFlags(e)
      btn.className = [
        e.id === selectedEntryId ? 'active' : '',
        e.kind === 'Restore' ? 'risk-undo' : flags.length > 1 ? 'risk-high' : flags.length ? 'risk-warn' : ''
      ]
        .filter(Boolean)
        .join(' ')
      btn.textContent = `#${i + 1}`
      btn.title = `${e.file} (${e.kind})`
      btn.onclick = () => {
        selectedEntryId = e.id
        renderTimeline()
      }
      return btn
    })
  )

  const scrubber = $<HTMLInputElement>('timelineScrubber')
  scrubber.max = String(Math.max(0, timelineEntries.length - 1))
  const idx = timelineEntries.findIndex((e) => e.id === selectedEntryId)
  scrubber.value = String(Math.max(0, idx))

  const list = $('eventList')
  list.replaceChildren(
    ...visible
      .slice()
      .reverse()
      .map((e) => {
        const btn = document.createElement('button')
        btn.type = 'button'
        btn.className = 'event-item' + (e.id === selectedEntryId ? ' active' : '')
        const title = document.createElement('strong')
        title.textContent = e.file
        const sub = document.createElement('small')
        sub.textContent = `${e.kind}${e.status ? ` · ${e.status}` : ''} · ${e.stamp}`
        btn.append(title, sub)
        btn.onclick = () => {
          selectedEntryId = e.id
          renderTimeline()
        }
        return btn
      })
  )

  updateTimelineSelectionUI()
}

function updateTimelineSelectionUI(): void {
  const entry = timelineEntries.find((e) => e.id === selectedEntryId) ?? timelineEntries[timelineEntries.length - 1]
  if (!entry) return
  $('selectedEventFile').textContent = entry.file
  $('selectedEventMeta').textContent = `${entry.kind}${entry.status ? ` · ${entry.status}` : ''} · ${entry.run} · ${entry.stamp}`
  $('diffBefore').textContent = entry.old ?? '(file created)'
  $('diffAfter').textContent = entry.body ?? '(file deleted)'

  const flags = computeRiskFlags(entry)
  $('selectedRiskBadges').replaceChildren(
    ...flags.map((f) => {
      const span = document.createElement('span')
      span.className = 'risk-pill'
      span.textContent = f
      return span
    })
  )

  const isPendingProposal = entry.kind === 'Proposal' && entry.status === 'Pending'
  $('rejectProposalBtn').hidden = !isPendingProposal
  $('approveProposalBtn').hidden = !isPendingProposal
  $('restoreSnapshotBtn').hidden = isPendingProposal || entry.kind === 'Restore'

  const latestOnFile = timelineEntries.filter((e) => e.file === entry.file && e.kind !== 'Proposal').at(-1)
  $<HTMLButtonElement>('restoreSnapshotBtn').disabled = !latestOnFile || latestOnFile.id !== entry.id

  if (isPendingProposal) {
    const gatedPass = lastGate.passed
    $<HTMLButtonElement>('approveProposalBtn').disabled = !gatedPass
    $('timelineActionMsg').textContent = gatedPass
      ? `IntentGuard passed (${lastGate.passedCount}/${lastGate.rows.length}). Ready to approve.`
      : `Approval blocked by IntentGuard (${lastGate.passedCount}/${lastGate.rows.length}). Fix pricing.js in ShadowOS & Store to pass.`
    $('timelineActionMsg').className = 'msg' + (gatedPass ? '' : ' err')
  } else {
    $('timelineActionMsg').textContent = ''
    $('timelineActionMsg').className = 'msg'
  }
}

function wireEvents(): void {
  document.querySelectorAll<HTMLButtonElement>('.tab').forEach((btn) => {
    btn.onclick = () => showTab(btn.dataset.tab as 'check' | 'shadow' | 'timeline' | 'architecture')
  })

  $('jumpShadowBtn').onclick = () => showTab('shadow')
  $('projectSelect').onchange = populateProjectView
  $('candidateScenario').onchange = updateComparisonCopy
  $('baselineInput').oninput = updateComparisonCopy
  $('dirtyToggle').onchange = () => {
    $('dirtyNote').hidden = !$<HTMLInputElement>('dirtyToggle').checked
  }
  $('journeyFileSelect').onchange = updateJourneyFileList
  $('runCheckBtn').onclick = () => {
    runSimulatedCheck().catch(console.error)
  }
  $('cancelCheckBtn').onclick = () => activeRunAbort?.abort()

  $('draftCheckBtn').onclick = async () => {
    const project = CHECK_PROJECTS[$<HTMLSelectElement>('projectSelect').value]
    const file = project.files.find((f) => f.name === $<HTMLSelectElement>('journeyFileSelect').value) ?? project.files[0]
    if (!file) return
    $<HTMLButtonElement>('draftCheckBtn').disabled = true
    $('draftMsg').textContent = 'Drafting check…'
    $('draftMsg').className = 'msg'
    try {
      const result = await draftPlaywrightCheck(
        file.name,
        file.exampleCode,
        $<HTMLTextAreaElement>('draftPrompt').value,
        currentModel()
      )
      $('draftOutput').textContent = result.code
      $('draftOutput').hidden = false
      $('draftMsg').textContent = `Draft ready (${result.source}). Save beside ${file.name} in both revisions before comparing.`
    } catch (err) {
      $('draftOutput').hidden = true
      $('draftMsg').textContent = err instanceof Error ? err.message : 'Failed to draft check.'
      $('draftMsg').className = 'msg err'
    } finally {
      $<HTMLButtonElement>('draftCheckBtn').disabled = false
    }
  }

  $<HTMLSelectElement>('shadowPresetSelect').onchange = (ev) => {
    const v = (ev.target as HTMLSelectElement).value
    if (v === 'bug') $<HTMLTextAreaElement>('pricingEditor').value = BUGGY_PRICING_CODE
    else if (v === 'fix') $<HTMLTextAreaElement>('pricingEditor').value = FIXED_PRICING_CODE
    renderShadowGate()
  }
  $<HTMLTextAreaElement>('pricingEditor').oninput = () => {
    $<HTMLSelectElement>('shadowPresetSelect').value = 'custom'
    renderShadowGate()
  }
  $('runShadowGateBtn').onclick = renderShadowGate

  $('addIntentCheckBtn').onclick = async () => {
    const btn = $<HTMLButtonElement>('addIntentCheckBtn')
    btn.disabled = true
    $('intentRuleMsg').textContent = 'Adding check…'
    $('intentRuleMsg').className = 'msg'
    try {
      const { check, source } = await synthesizeIntentCheck($<HTMLInputElement>('intentRuleInput').value, currentModel())
      const prior = activeChecks.find(
        (c) => c.at === check.at && c.read === check.read && c.selector === check.selector
      )
      if (prior && (prior.expect !== check.expect || prior.preserve !== check.preserve)) {
        throw new Error(`Conflicting existing check: ${prior.name}`)
      }
      if (!prior) activeChecks.push(check)
      $('intentRuleMsg').textContent = prior ? `Already covered (${prior.name}).` : `Added check (${source}).`
      renderShadowGate()
    } catch (err) {
      $('intentRuleMsg').textContent = err instanceof Error ? err.message : 'Could not add check.'
      $('intentRuleMsg').className = 'msg err'
    } finally {
      btn.disabled = false
    }
  }

  $<HTMLInputElement>('timelineScrubber').oninput = (ev) => {
    const idx = Number((ev.target as HTMLInputElement).value)
    if (timelineEntries[idx]) {
      selectedEntryId = timelineEntries[idx].id
      renderTimeline()
    }
  }
  $('eventFilter').onchange = renderTimeline

  $('runAiReviewBtn').onclick = async () => {
    const entry = timelineEntries.find((e) => e.id === selectedEntryId)
    if (!entry) return
    const btn = $<HTMLButtonElement>('runAiReviewBtn')
    btn.disabled = true
    btn.textContent = 'Reviewing…'
    try {
      const r = await reviewSnapshot(entry, currentModel())
      $('aiReviewCard').hidden = false
      $('aiVerdictTitle').textContent = `Recommendation: ${r.recommendation}`
      $('aiSourceTag').textContent = r.source
      $('aiChangeText').textContent = `Change: ${r.change}`
      $('aiImpactText').textContent = `Impact: ${r.impact}`
      $('aiReasonText').textContent = `Reason: ${r.reason}`
      $('aiTestText').textContent = `Test: ${r.test}`
    } finally {
      btn.disabled = false
      btn.textContent = '✦ AI Review'
    }
  }

  $('restoreSnapshotBtn').onclick = () => {
    const entry = timelineEntries.find((e) => e.id === selectedEntryId)
    if (!entry) return
    if ($<HTMLInputElement>('diskConflictToggle').checked) {
      $('timelineActionMsg').textContent = 'Conflict. Disk contents changed since snapshot — restore blocked safely.'
      $('timelineActionMsg').className = 'msg err'
      return
    }
    const nextId = Math.max(...timelineEntries.map((e) => e.id)) + 1
    const restored: TimelineEntry = {
      id: nextId,
      file: entry.file,
      kind: 'Restore',
      stamp: 'Just now',
      run: 'Manual restore',
      old: entry.body,
      body: entry.old
    }
    timelineEntries.push(restored)
    selectedEntryId = nextId
    renderTimeline()
    $('timelineActionMsg').textContent = `Restored ${entry.file} via atomic disk check.`
    $('timelineActionMsg').className = 'msg'
  }

  $('rejectProposalBtn').onclick = () => {
    const entry = timelineEntries.find((e) => e.id === selectedEntryId)
    if (!entry) return
    entry.status = 'Rejected'
    renderTimeline()
    $('timelineActionMsg').textContent = `Proposal #${entry.id} rejected.`
    $('timelineActionMsg').className = 'msg'
  }

  $('approveProposalBtn').onclick = () => {
    const entry = timelineEntries.find((e) => e.id === selectedEntryId)
    if (!entry || !lastGate.passed) return
    entry.status = 'Approved'
    entry.body = $<HTMLTextAreaElement>('pricingEditor').value
    renderTimeline()
    $('timelineActionMsg').textContent = `Proposal #${entry.id} approved and applied.`
    $('timelineActionMsg').className = 'msg'
  }

  $('resetTimelineBtn').onclick = () => {
    timelineEntries = INITIAL_TIMELINE.map((item) => ({ ...item }))
    selectedEntryId = timelineEntries[timelineEntries.length - 1].id
    $('aiReviewCard').hidden = true
    renderTimeline()
    $('timelineActionMsg').textContent = 'Timeline reset.'
    $('timelineActionMsg').className = 'msg'
  }

  const dlg = $<HTMLDialogElement>('apiKeyDialog')
  $('keyStatusBtn').onclick = () => dlg.showModal()
  $('closeKeyDlgBtn').onclick = () => dlg.close()
  $('saveSessionKeyBtn').onclick = () => {
    const val = $<HTMLInputElement>('sessionApiKeyInput').value.trim()
    setSessionApiKey(val)
    customKeyProvided = Boolean(val)
    updateKeyPill()
    dlg.close()
  }
  $('clearSessionKeyBtn').onclick = () => {
    $<HTMLInputElement>('sessionApiKeyInput').value = ''
    setSessionApiKey('')
    customKeyProvided = false
    updateKeyPill()
    dlg.close()
  }
}

updateKeyPill()
wireEvents()
populateProjectView()
$<HTMLTextAreaElement>('pricingEditor').value = BUGGY_PRICING_CODE
renderShadowGate()
renderTimeline()
