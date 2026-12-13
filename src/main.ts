import './styles.css'
import {
  CHECK_PROJECTS,
  INITIAL_TIMELINE,
  BUGGY_PRICING_CODE,
  FIXED_PRICING_CODE,
  type BlastRadiusSummary,
  type CandidatePreset,
  type TimelineEntry
} from './scenarios'
import {
  DEFAULT_CHECKS,
  computeRiskFlags,
  evaluateCustomPlaywrightSpec,
  evaluateStoreGate,
  formatFailureExplanation,
  inspectPlaywrightSpec,
  normalizeCssColor,
  type GateEvaluation,
  type IntentCheck
} from './sim'
import {
  draftPlaywrightCheck,
  reviewSnapshot,
  synthesizeIntentCheck,
  type SupportedModel
} from './gemini'
import { renderCheckMetricsChart, type MetricRunPoint } from './CheckMetricsChart'

function $<T extends HTMLElement = HTMLElement>(id: string): T {
  const el = document.getElementById(id)
  if (!el) throw new Error(`Missing element #${id}`)
  return el as T
}

const CUSTOM_SPEC_OPTION = '__custom__'

let activeChecks: IntentCheck[] = [...DEFAULT_CHECKS]
let lastGate: GateEvaluation = evaluateStoreGate(BUGGY_PRICING_CODE, activeChecks)
let timelineEntries: TimelineEntry[] = INITIAL_TIMELINE.map((item) => ({ ...item }))
let sandboxFiles: Record<string, string> = {}
let selectedEntryId = timelineEntries[timelineEntries.length - 1].id
let lastSelectedTimelineIndex = timelineEntries.length - 1
let lastRailSignature = ''
let lastEventListSignature = ''
let activeRunAbort: AbortController | null = null
let lastDraftedCode = ''
const customSpecsByProject: Record<string, string> = {}

const metricsHistoryByProject: Record<string, MetricRunPoint[]> = {
  fieldnotes: [
    { label: 'Run #1', sha: '1e4a09b', successRate: 100, coverage: 78, verdict: 'passed' },
    { label: 'Run #2', sha: '2b8c31f', successRate: 100, coverage: 82, verdict: 'passed' },
    { label: 'Run #3', sha: '3d91e04', successRate: 67, coverage: 80, verdict: 'regression' },
    { label: 'Run #4', sha: '4f81a2c', successRate: 100, coverage: 86, verdict: 'passed' }
  ],
  mandir: [
    { label: 'Run #1', sha: '3a10c4e', successRate: 100, coverage: 74, verdict: 'passed' },
    { label: 'Run #2', sha: '4e52b91', successRate: 100, coverage: 79, verdict: 'passed' },
    { label: 'Run #3', sha: '5c83a12', successRate: 50, coverage: 77, verdict: 'regression' },
    { label: 'Run #4', sha: '6f2a901', successRate: 100, coverage: 84, verdict: 'passed' }
  ]
}

function getProjectMetrics(projectId: string): MetricRunPoint[] {
  if (!metricsHistoryByProject[projectId]) {
    metricsHistoryByProject[projectId] = [
      { label: 'Run #1', sha: 'init001', successRate: 100, coverage: 72, verdict: 'passed' }
    ]
  }
  return metricsHistoryByProject[projectId]
}

function refreshCheckMetricsChart(): void {
  const projectId = $<HTMLSelectElement>('projectSelect').value
  const project = CHECK_PROJECTS[projectId]
  const box = $('checkMetricsBox')
  if (!project || project.issue) {
    box.hidden = true
    return
  }
  box.hidden = false
  renderCheckMetricsChart($('checkMetricsChartRoot'), project.label, [...getProjectMetrics(projectId)])
}

type CodeLineTone = 'normal' | 'comment' | 'add' | 'warn' | 'err'

function renderHackerLines(
  pre: HTMLElement,
  entries: Array<{ text: string; tone?: CodeLineTone }>,
  hasError = false
): void {
  pre.classList.toggle('hacker-has-error', hasError)
  pre.replaceChildren(
    ...entries.map((item, idx) => {
      const lineEl = document.createElement('span')
      const tone = item.tone ?? 'normal'
      lineEl.className = tone === 'normal' ? 'code-line' : `code-line code-line-${tone}`
      const numEl = document.createElement('span')
      numEl.className = 'code-line-num'
      numEl.textContent = String(idx + 1).padStart(2, '0')
      lineEl.append(numEl, document.createTextNode(item.text))
      return lineEl
    })
  )
}

function classifyCodeLine(line: string): CodeLineTone {
  const trimmed = line.trim()
  if (/amount\s*-\s*amount|\breturn\s+0\s*;?|\btotal\s*:\s*0\b|\bERR_BREACH\b|\bCOMPROMISED\b|\bBLOCKED\b|\bFAILED\b|^\s*Error:|Expected(?: string| substring)?:|Received(?: string| substring)?:|\(file deleted\)/i.test(trimmed)) {
    return 'err'
  }
  if (/^\s*\/\//.test(trimmed)) return 'comment'
  return 'normal'
}

function renderHackerDiff(pre: HTMLElement, text: string | null, otherText: string | null, side: 'before' | 'after'): void {
  if (text === null) {
    const label = side === 'before' ? '// [SYS::INIT] file did not exist prior to snapshot' : '// [ERR::DELETE] (file deleted)'
    renderHackerLines(pre, [{ text: label, tone: side === 'after' ? 'err' : 'comment' }], side === 'after')
    return
  }
  const lines = text.split('\n')
  const otherSet = new Set((otherText ?? '').split('\n'))
  let hasErr = false
  const entries = lines.map((line) => {
    const baseTone = classifyCodeLine(line)
    if (baseTone === 'err') {
      hasErr = true
      return { text: line, tone: 'err' as CodeLineTone }
    }
    if (otherText !== null && !otherSet.has(line) && line.trim()) {
      if (side === 'before') {
        hasErr = true
        return { text: `- ${line}`, tone: 'err' as CodeLineTone }
      }
      return { text: `+ ${line}`, tone: 'add' as CodeLineTone }
    }
    return { text: line, tone: baseTone }
  })
  renderHackerLines(pre, entries, hasErr)
}

function renderHackerTechnicalReview(
  pre: HTMLElement,
  report: {
    project: string
    spec: string
    customSpec: boolean
    base: string
    candidate: string
    verdict: 'passed' | 'regression' | 'inconclusive'
    passRate: number
    coverage: number
    reason: string | null
    tests: Array<{ title: string; state: 'pass' | 'assertion' | 'inconclusive'; error?: string }>
  }
): void {
  const isErr = report.verdict === 'regression'
  const isWarn = report.verdict === 'inconclusive'
  const statusBanner = isErr
    ? '[BREACH::REGRESSION_DETECTED]'
    : isWarn
      ? '[WARN::INCONCLUSIVE_TRACE]'
      : '[VERIFIED::INTEGRITY_CLEAN]'
  const integrity = isErr ? 'COMPROMISED' : isWarn ? 'UNVERIFIED' : 'INTACT'
  const gateLock = isErr ? 'BLOCKED' : isWarn ? 'HOLD' : 'UNLOCKED'

  const lines: Array<{ text: string; tone: CodeLineTone }> = [
    { text: '// [UNDOAI::SEC_REVIEW] v2.1 // KERNEL_AUDIT_TRACE', tone: 'comment' },
    { text: `// TARGET_REPO   :: ${report.project}`, tone: 'comment' },
    { text: `// SPEC_VECTOR   :: ${report.spec}${report.customSpec ? ' (CUSTOM_INJECTED)' : ''}`, tone: 'comment' },
    { text: `// COMMIT_DIFF   :: ${report.base || 'NONE'} -> ${report.candidate}`, tone: 'comment' },
    { text: `// GATE_VERDICT  :: ${statusBanner}`, tone: isErr ? 'err' : isWarn ? 'warn' : 'add' },
    { text: 'const auditReview = {', tone: 'normal' },
    { text: `  integrity: ${JSON.stringify(integrity)},`, tone: isErr ? 'err' : isWarn ? 'warn' : 'add' },
    { text: `  verdict: ${JSON.stringify(report.verdict)},`, tone: isErr ? 'err' : isWarn ? 'warn' : 'add' },
    { text: `  passRate: "${report.passRate}%",`, tone: report.passRate < 100 ? 'err' : 'add' },
    { text: `  codeCoverage: "${report.coverage}%",`, tone: 'normal' }
  ]

  if (report.reason) {
    lines.push({ text: '  breachTrace: [', tone: 'err' })
    report.reason.split('\n').forEach((rLine) => {
      lines.push({ text: `    ${JSON.stringify(rLine)},`, tone: 'err' })
    })
    lines.push({ text: '  ],', tone: 'err' })
  } else {
    lines.push({ text: '  breachTrace: null,', tone: 'comment' })
  }

  lines.push({ text: '  assertions: [', tone: 'normal' })
  if (report.tests.length === 0) {
    lines.push({ text: '    // no assertions executed', tone: 'warn' })
  } else {
    report.tests.forEach((t, idx) => {
      const comma = idx < report.tests.length - 1 ? ',' : ''
      const status = t.state === 'pass' ? 'OK_PASS' : t.state === 'assertion' ? 'ERR_BREACH' : 'WARN_INCOMPLETE'
      const tone: CodeLineTone = t.state === 'assertion' ? 'err' : t.state === 'inconclusive' ? 'warn' : 'add'
      lines.push({
        text: `    { probe: ${JSON.stringify(t.title)}, status: "${status}" }${comma}`,
        tone
      })
    })
  }
  lines.push({ text: '  ]', tone: 'normal' })
  lines.push({ text: '};', tone: 'normal' })
  lines.push({
    text: `// [EOF::AUDIT_LOCK] :: approve_gate=${gateLock}`,
    tone: isErr ? 'err' : isWarn ? 'warn' : 'comment'
  })

  renderHackerLines(pre, lines, isErr)
}

async function exitOutcomeRows(): Promise<void> {
  const ul = $('outcomeTests')
  const rows = Array.from(ul.querySelectorAll<HTMLLIElement>('.outcome-row'))
  if (!rows.length) {
    ul.replaceChildren()
    return
  }
  rows.forEach((row, idx) => {
    row.style.setProperty('--row-index', String(idx))
    row.classList.add('outcome-row-exit')
  })
  await new Promise<void>((resolve) => setTimeout(resolve, Math.min(340, 210 + rows.length * 28)))
  ul.replaceChildren()
}

function renderOutcomeRows(
  tests: Array<{ title: string; state: 'pass' | 'assertion' | 'inconclusive' }>
): void {
  const ul = $('outcomeTests')
  ul.replaceChildren(
    ...tests.map((t, idx) => {
      const li = document.createElement('li')
      li.className = `outcome-row state-${t.state}`
      li.style.setProperty('--row-index', String(idx))

      const left = document.createElement('span')
      left.className = 'outcome-row-title'
      const dot = document.createElement('span')
      dot.className = 'outcome-dot'
      left.append(dot, document.createTextNode(t.title))

      const badge = document.createElement('span')
      badge.className = 'outcome-badge'
      badge.textContent = { pass: 'OK · Passed', assertion: 'ERR · Failed', inconclusive: 'WARN · Incomplete' }[t.state]

      li.append(left, badge)
      return li
    })
  )
}

function isCustomSpecSelected(): boolean {
  return $<HTMLSelectElement>('journeyFileSelect').value === CUSTOM_SPEC_OPTION
}

function currentModel(): SupportedModel {
  return ($<HTMLSelectElement>('modelSelect').value as SupportedModel) || 'gemini-3.5-flash-lite'
}

type AppTab = 'check' | 'shadow' | 'timeline' | 'architecture' | 'guide'

function showTab(tab: AppTab): void {
  document.querySelectorAll<HTMLButtonElement>('.tab').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.tab === tab)
  })
  ;(['check', 'shadow', 'timeline', 'architecture', 'guide'] as const).forEach((name) => {
    $(`view-${name}`).hidden = name !== tab
  })
  if (tab === 'timeline') {
    requestAnimationFrame(updateRailIndicator)
  }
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
  $('useDraftInCustomBtn').hidden = true
  $('draftMsg').textContent = ''

  if (project.issue) {
    $('comparisonLabel').textContent = project.baselineSha
      ? `Baseline commit ${project.baselineSha}`
      : 'No earlier commit available yet.'
    $('setupIssue').textContent = project.issue
    $('setupIssue').hidden = false
    $('journeysSection').hidden = true
    $('customSpecPanel').hidden = true
    $('outcomeTests').replaceChildren()
    candSelect.replaceChildren()
    fileSelect.replaceChildren()
    refreshCheckMetricsChart()
    return
  }

  $('setupIssue').hidden = true
  $('journeysSection').hidden = false

  const prevVal = candSelect.value
  candSelect.replaceChildren(...project.presets.map((p) => new Option(p.label, p.id)))
  if (project.presets.some((p) => p.id === prevVal)) candSelect.value = prevVal

  const prevFile = fileSelect.value
  fileSelect.replaceChildren(
    ...project.files.map((f) => new Option(f.name, f.name)),
    new Option('Custom Playwright spec (inline editor)', CUSTOM_SPEC_OPTION)
  )
  if (prevFile === CUSTOM_SPEC_OPTION) {
    fileSelect.value = CUSTOM_SPEC_OPTION
  }
  const editor = $<HTMLTextAreaElement>('customSpecEditor')
  editor.value = customSpecsByProject[id] ?? project.files[0]?.exampleCode ?? ''
  updateComparisonCopy()
  updateJourneyFileList()
  refreshCheckMetricsChart()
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
  const projectId = $<HTMLSelectElement>('projectSelect').value
  const project = CHECK_PROJECTS[projectId]
  const fileName = $<HTMLSelectElement>('journeyFileSelect').value
  const customMode = fileName === CUSTOM_SPEC_OPTION
  const ul = $('journeyTitles')

  $('customSpecPanel').hidden = !customMode
  $('toggleCustomSpecBtn').textContent = customMode ? 'Use built-in check file' : 'Write custom Playwright spec'

  if (customMode) {
    const editor = $<HTMLTextAreaElement>('customSpecEditor')
    const code = editor.value
    customSpecsByProject[projectId] = code
    const parsed = inspectPlaywrightSpec(code)
    const status = $('customSpecStatus')
    if (parsed.error) {
      editor.classList.add('code-has-error')
      status.textContent = `Spec syntax error: ${parsed.error}`
      status.className = 'msg err'
      ul.replaceChildren()
    } else if (parsed.titles.length === 0) {
      editor.classList.add('code-has-error')
      status.textContent = 'Add at least one test("...", async ({ page }) => { ... }) block.'
      status.className = 'msg err'
      ul.replaceChildren()
    } else {
      editor.classList.remove('code-has-error')
      status.textContent = `Ready · ${parsed.titles.length} test${parsed.titles.length === 1 ? '' : 's'}, ${parsed.assertionCount} assertion${parsed.assertionCount === 1 ? '' : 's'} detected.`
      status.className = 'msg'
      ul.replaceChildren(
        ...parsed.titles.map((title) => {
          const li = document.createElement('li')
          li.textContent = title
          return li
        })
      )
    }
    return
  }

  const file = project.files.find((f) => f.name === fileName) ?? project.files[0]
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
  $('outcomeExplanation').textContent = ''
  $('outcomeExplanation').className = ''
  $('outcomePhase').removeAttribute('data-verdict')

  await exitOutcomeRows()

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
      await waitPhase(440)
    }

    const customMode = isCustomSpecSelected()
    const customSpecName = $<HTMLInputElement>('customSpecFileName').value.trim() || 'tests/custom.spec.ts'
    const outcome = customMode
      ? await evaluateCustomPlaywrightSpec(
          project.id,
          preset.id,
          $<HTMLTextAreaElement>('customSpecEditor').value,
          $<HTMLTextAreaElement>('pricingEditor').value
        )
      : {
          verdict: preset.verdict,
          reason: preset.reason,
          tests: preset.tests
        }

    const headlines: Record<CandidatePreset['verdict'], string> = {
      passed: 'Your change passed these checks',
      regression: 'Your change broke a check',
      inconclusive: 'UndoAI couldn’t finish this check'
    }
    $('outcomeHeadline').textContent = headlines[outcome.verdict]
    $('outcomePhase').textContent = outcome.verdict.toUpperCase()
    $('outcomePhase').setAttribute('data-verdict', outcome.verdict)
    renderOutcomeRows(outcome.tests)

    if (outcome.verdict === 'regression' && outcome.reason) {
      $('outcomeExplanation').textContent = formatFailureExplanation(outcome.reason)
      $('outcomeExplanation').className = 'bad-text'
    } else if (outcome.verdict === 'inconclusive' && outcome.reason) {
      $('outcomeExplanation').textContent = outcome.reason.startsWith('Custom Playwright spec') || outcome.reason.startsWith('No test(')
        ? outcome.reason
        : `${outcome.reason} Select revisions with shared test files to re-run.`
      $('outcomeExplanation').className = 'warn-text'
    } else {
      $('outcomeExplanation').textContent = 'All exercised journeys matched the baseline behavior.'
      $('outcomeExplanation').className = ''
    }

    const totalTests = outcome.tests.length
    const passedTests = outcome.tests.filter((t) => t.state === 'pass').length
    const passRate = totalTests > 0 ? Math.round((passedTests / totalTests) * 100) : outcome.verdict === 'passed' ? 100 : 0
    const history = getProjectMetrics(project.id)
    const prevCov = history[history.length - 1]?.coverage ?? 80
    const coverageDelta =
      outcome.verdict === 'passed'
        ? customMode
          ? 3
          : 2
        : outcome.verdict === 'regression'
          ? -4
          : -1
    const coverage = Math.max(40, Math.min(99, prevCov + coverageDelta))
    const specLabel = customMode ? customSpecName : $<HTMLSelectElement>('journeyFileSelect').value

    history.push({
      label: `Run #${history.length + 1}`,
      sha: preset.candidateSha,
      successRate: passRate,
      coverage,
      verdict: outcome.verdict,
      specName: specLabel
    })
    if (history.length > 10) history.shift()
    refreshCheckMetricsChart()

    $('technicalDetails').hidden = false
    renderHackerTechnicalReview($('technicalJson'), {
      project: project.label,
      spec: specLabel,
      customSpec: customMode,
      base: project.baselineSha,
      candidate: preset.candidateSha,
      verdict: outcome.verdict,
      passRate,
      coverage,
      reason: outcome.reason ?? null,
      tests: outcome.tests
    })
  } catch {
    $('outcomeHeadline').textContent = 'UndoAI couldn’t finish this check'
    $('outcomePhase').textContent = 'CANCELLED'
    $('outcomePhase').setAttribute('data-verdict', 'inconclusive')
    $('outcomeExplanation').textContent = 'Check cancelled. You can run it again.'
    $('outcomeExplanation').className = 'warn-text'
    $('technicalDetails').hidden = false
    renderHackerTechnicalReview($('technicalJson'), {
      project: project.label,
      spec: $<HTMLSelectElement>('journeyFileSelect').value,
      customSpec: isCustomSpecSelected(),
      base: project.baselineSha,
      candidate: preset.candidateSha,
      verdict: 'inconclusive',
      passRate: 0,
      coverage: getProjectMetrics(project.id).at(-1)?.coverage ?? 80,
      reason: 'SIGINT :: Run interrupted by operator.',
      tests: []
    })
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
  $('shadowVerdictTag').setAttribute('data-state', lastGate.passed ? 'passed' : 'failed')
  $<HTMLTextAreaElement>('pricingEditor').classList.toggle('code-has-error', !lastGate.passed)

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

function updateRailIndicator(): void {
  const rail = $('timelineRail')
  const indicator = $('railIndicator')
  const activeBtn = rail.querySelector<HTMLButtonElement>('button.active')
  if (!activeBtn || rail.clientWidth === 0) {
    indicator.style.opacity = '0'
    return
  }
  const offsetLeft = activeBtn.offsetLeft - rail.scrollLeft
  indicator.style.width = `${activeBtn.offsetWidth}px`
  indicator.style.transform = `translateX(${offsetLeft}px)`
  indicator.style.opacity = '1'
}

function updateScrubberProgress(index: number, total: number): void {
  const scrubber = $<HTMLInputElement>('timelineScrubber')
  const max = Math.max(0, total - 1)
  const clamped = Math.max(0, Math.min(max, index))
  scrubber.max = String(max)
  scrubber.value = String(clamped)
  const pct = max > 0 ? (clamped / max) * 100 : 100
  scrubber.style.setProperty('--scrub-progress', `${pct}%`)
}

function animateTimelineTransition(direction: -1 | 0 | 1): void {
  if (direction === 0) return
  const card = $('timelineDetailCard')
  card.classList.remove('anim-forward', 'anim-backward')
  void card.offsetWidth
  card.classList.add(direction > 0 ? 'anim-forward' : 'anim-backward')
}

function selectTimelineEntry(id: number): void {
  if (id === selectedEntryId) return
  const prevIdx = timelineEntries.findIndex((e) => e.id === selectedEntryId)
  const nextIdx = timelineEntries.findIndex((e) => e.id === id)
  selectedEntryId = id
  $('aiReviewCard').hidden = true
  renderTimeline(prevIdx >= 0 && nextIdx >= 0 ? (nextIdx > prevIdx ? 1 : -1) : 0)
}

function exportTimelineJson(): void {
  const filter = $<HTMLSelectElement>('eventFilter').value
  const exportedAt = new Date().toISOString()
  const stamp = exportedAt.replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z').replace('T', '-')
  const fileName = `undoai-timeline-${stamp}.json`

  const sessionRail = timelineEntries.map((entry, idx) => {
    const riskFlags = computeRiskFlags(entry)
    const riskLevel =
      entry.kind === 'Restore'
        ? 'restore'
        : riskFlags.length > 1
          ? 'high'
          : riskFlags.length === 1
            ? 'warn'
            : 'normal'
    return {
      index: idx + 1,
      id: entry.id,
      file: entry.file,
      kind: entry.kind,
      status: entry.status ?? null,
      stamp: entry.stamp,
      run: entry.run,
      agent: entry.agent ?? null,
      riskLevel,
      riskFlags
    }
  })

  const payload = {
    schemaVersion: 'undoai.timeline.v1',
    exportedAt,
    activeFilter: filter,
    selectedEntryId,
    intentGuard: {
      passed: lastGate.passed,
      passedCount: lastGate.passedCount,
      totalChecks: lastGate.rows.length
    },
    sessionRail,
    snapshots: timelineEntries.map((entry, idx) => ({
      index: idx + 1,
      ...entry,
      riskFlags: computeRiskFlags(entry)
    }))
  }

  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' })
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = fileName
  document.body.appendChild(link)
  link.click()
  link.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1000)

  $('timelineActionMsg').textContent = `Exported ${timelineEntries.length} snapshots to ${fileName}.`
  $('timelineActionMsg').className = 'msg'
}

function renderTimeline(transitionDirection: -1 | 0 | 1 = 0): void {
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
  const railSignature = timelineEntries
    .map((e) => `${e.id}:${e.kind}:${e.status ?? ''}:${computeRiskFlags(e).length}`)
    .join('|')

  if (railSignature !== lastRailSignature) {
    lastRailSignature = railSignature
    rail.replaceChildren(
      ...timelineEntries.map((e, i) => {
        const btn = document.createElement('button')
        btn.type = 'button'
        btn.dataset.entryId = String(e.id)
        const flags = computeRiskFlags(e)
        btn.className = [
          e.kind === 'Restore' ? 'risk-undo' : flags.length > 1 ? 'risk-high' : flags.length ? 'risk-warn' : ''
        ]
          .filter(Boolean)
          .join(' ')
        btn.textContent = `#${i + 1}`
        btn.title = `${e.file} (${e.kind})`
        btn.onclick = () => selectTimelineEntry(e.id)
        return btn
      })
    )
  }

  rail.querySelectorAll<HTMLButtonElement>('button[data-entry-id]').forEach((btn) => {
    const isActive = Number(btn.dataset.entryId) === selectedEntryId
    btn.classList.toggle('active', isActive)
    btn.setAttribute('aria-selected', String(isActive))
    if (isActive) {
      btn.scrollIntoView({ behavior: 'smooth', inline: 'nearest', block: 'nearest' })
    }
  })

  const idx = timelineEntries.findIndex((e) => e.id === selectedEntryId)
  updateScrubberProgress(idx, timelineEntries.length)

  const list = $('eventList')
  const listEntries = visible.slice().reverse()
  const listSignature = `${filter}::${listEntries.map((e) => `${e.id}:${e.kind}:${e.status ?? ''}:${e.stamp}`).join('|')}`

  if (listSignature !== lastEventListSignature) {
    lastEventListSignature = listSignature
    list.replaceChildren(
      ...listEntries.map((e) => {
        const btn = document.createElement('button')
        btn.type = 'button'
        btn.dataset.entryId = String(e.id)
        btn.className = 'event-item'
        const title = document.createElement('strong')
        title.textContent = e.file
        const sub = document.createElement('small')
        sub.textContent = `${e.kind}${e.status ? ` · ${e.status}` : ''} · ${e.stamp}`
        btn.append(title, sub)
        btn.onclick = () => selectTimelineEntry(e.id)
        return btn
      })
    )
  }

  list.querySelectorAll<HTMLButtonElement>('button[data-entry-id]').forEach((btn) => {
    const isActive = Number(btn.dataset.entryId) === selectedEntryId
    btn.classList.toggle('active', isActive)
    if (isActive) {
      btn.scrollIntoView({ behavior: 'smooth', block: 'nearest' })
    }
  })

  updateTimelineSelectionUI()
  requestAnimationFrame(updateRailIndicator)
  if (transitionDirection !== 0 && idx !== lastSelectedTimelineIndex) {
    animateTimelineTransition(transitionDirection)
  }
  lastSelectedTimelineIndex = idx
}

function createBlastTier(
  label: string,
  files: string[],
  tierClass: string,
  nodeClass: string
): HTMLDivElement {
  const tier = document.createElement('div')
  tier.className = `blast-tier ${tierClass}`.trim()

  const heading = document.createElement('span')
  heading.className = 'blast-tier-label'
  heading.textContent = label

  const items = document.createElement('div')
  items.className = 'blast-tier-items'

  if (files.length === 0) {
    const empty = document.createElement('span')
    empty.className = 'blast-node-empty'
    empty.textContent = 'None'
    items.appendChild(empty)
  } else {
    files.forEach((f) => {
      const node = document.createElement('span')
      node.className = `blast-node ${nodeClass}`.trim()
      node.textContent = f
      items.appendChild(node)
    })
  }

  tier.append(heading, items)
  return tier
}

function renderBlastRadius(blast?: BlastRadiusSummary): void {
  const card = $('blastRadiusCard')
  const statBlast = $('statBlastSummary')
  if (!blast) {
    card.hidden = true
    statBlast.textContent = 'No dependency graph'
    return
  }
  card.hidden = false
  const count = blast.affectedFiles.length
  const badge = $('blastSeverityBadge')
  badge.textContent = `${blast.severity.toUpperCase()} · ${count} downstream ${count === 1 ? 'file' : 'files'}`
  badge.setAttribute('data-severity', blast.severity)

  statBlast.textContent = `${blast.targetFile} · ${count} impacted (${blast.source})`

  const sourceTag = $('blastSourceTag')
  sourceTag.textContent =
    blast.source === 'graphify' ? 'source: graphify (graph.json)' : 'source: static-fallback'

  $('blastSummaryText').textContent = blast.summary

  const flow = $('blastFlowDiagram')
  const arrow1 = document.createElement('div')
  arrow1.className = 'blast-arrow'
  arrow1.setAttribute('aria-hidden', 'true')
  arrow1.textContent = '→'

  const arrow2 = document.createElement('div')
  arrow2.className = 'blast-arrow'
  arrow2.setAttribute('aria-hidden', 'true')
  arrow2.textContent = '→'

  flow.replaceChildren(
    createBlastTier(
      'Edited file',
      [blast.targetFile],
      blast.severity === 'high' ? 'blast-tier-origin is-high' : 'blast-tier-origin',
      'blast-node-origin'
    ),
    arrow1,
    createBlastTier('Direct dependents', blast.directDependents, 'blast-tier-direct', 'blast-node-direct'),
    arrow2,
    createBlastTier('Transitive dependents', blast.transitiveDependents, '', '')
  )
}

function renderWorkspaceFilesBar(selectedEntry?: TimelineEntry): void {
  const container = $('workspaceFilesBar')
  const filePaths = Object.keys(sandboxFiles)
  if (filePaths.length === 0) {
    container.replaceChildren()
    return
  }

  const impactedSet = new Set(selectedEntry?.blastRadius?.affectedFiles ?? [])
  const directSet = new Set(selectedEntry?.blastRadius?.directDependents ?? [])

  container.replaceChildren(
    ...filePaths.map((filePath) => {
      const content = sandboxFiles[filePath] ?? ''
      const isBroken = /amount\s*-\s*amount|\breturn\s+0\s*;?|\btotal\s*:\s*0\b/.test(content)
      const latestForFile = timelineEntries.filter((e) => e.file === filePath && e.kind !== 'Proposal').at(-1)
      const isModifiedSafe = Boolean(latestForFile && latestForFile.kind === 'Modified' && !isBroken)
      const isImpacted = impactedSet.has(filePath)
      const isSelected = selectedEntry?.file === filePath

      const btn = document.createElement('button')
      btn.type = 'button'
      const classes = ['ws-file-card']
      if (isBroken) classes.push('state-broken')
      else if (isImpacted) classes.push('state-impacted')
      else if (isModifiedSafe) classes.push('state-modified')
      if (isSelected) classes.push('is-selected')
      btn.className = classes.join(' ')

      const nameEl = document.createElement('span')
      nameEl.className = 'ws-file-name'
      nameEl.textContent = filePath

      const stateEl = document.createElement('span')
      stateEl.className = 'ws-file-state'
      if (isBroken) {
        stateEl.textContent = 'Regression · total: 0'
      } else if (isImpacted) {
        stateEl.textContent = directSet.has(filePath) ? 'Impacted · direct' : 'Impacted · transitive'
      } else if (isModifiedSafe) {
        stateEl.textContent = 'Modified · safe'
      } else if (latestForFile?.kind === 'Restore') {
        stateEl.textContent = 'Restored · clean'
      } else {
        stateEl.textContent = 'Baseline · clean'
      }

      btn.append(nameEl, stateEl)
      btn.onclick = () => {
        if (latestForFile) {
          selectTimelineEntry(latestForFile.id)
        } else {
          $('timelineActionMsg').textContent = `${filePath} is untouched on disk and depends on upstream sandbox modules.`
          $('timelineActionMsg').className = 'msg'
        }
      }
      return btn
    })
  )
}

function updateTimelineSelectionUI(): void {
  const entry = timelineEntries.find((e) => e.id === selectedEntryId) ?? timelineEntries[timelineEntries.length - 1]
  if (!entry) return
  $('selectedEventFile').textContent = entry.file
  $('selectedEventMeta').textContent = `${entry.kind}${entry.status ? ` · ${entry.status}` : ''} · ${entry.run} · ${entry.stamp}`
  $('railCountMeta').textContent = `${timelineEntries.length} snapshot${timelineEntries.length === 1 ? '' : 's'}`
  renderHackerDiff($('diffBefore'), entry.old, entry.body, 'before')
  renderHackerDiff($('diffAfter'), entry.body, entry.old, 'after')
  renderBlastRadius(entry.blastRadius)
  renderWorkspaceFilesBar(entry)

  const flags = computeRiskFlags(entry)
  const riskChildren: Node[] = []
  flags.forEach((f, idx) => {
    if (idx > 0) {
      const sep = document.createElement('span')
      sep.className = 'meta-sep'
      sep.textContent = '·'
      riskChildren.push(sep)
    }
    const span = document.createElement('span')
    span.className = 'risk-inline-item'
    span.textContent = f
    riskChildren.push(span)
  })
  $('selectedRiskBadges').replaceChildren(...riskChildren)

  const isPendingProposal = entry.kind === 'Proposal' && entry.status === 'Pending'
  $('rejectProposalBtn').hidden = !isPendingProposal
  $('approveProposalBtn').hidden = !isPendingProposal
  $('restoreSnapshotBtn').hidden = isPendingProposal || entry.kind === 'Restore'

  const latestOnFile = timelineEntries.filter((e) => e.file === entry.file && e.kind !== 'Proposal').at(-1)
  $<HTMLButtonElement>('restoreSnapshotBtn').disabled =
    !latestOnFile || latestOnFile.id !== entry.id || entry.old === null

  if (isPendingProposal) {
    const gatedPass = lastGate.passed
    $<HTMLButtonElement>('approveProposalBtn').disabled = !gatedPass
    $('timelineActionMsg').textContent = gatedPass
      ? `IntentGuard passed (${lastGate.passedCount}/${lastGate.rows.length}). Ready to approve.`
      : `Approval blocked by IntentGuard (${lastGate.passedCount}/${lastGate.rows.length}). Fix pricing.js in ShadowOS Gate to pass.`
    $('timelineActionMsg').className = 'msg' + (gatedPass ? '' : ' err')
  } else {
    $('timelineActionMsg').textContent = ''
    $('timelineActionMsg').className = 'msg'
  }
}

interface SandboxApiState {
  sandboxMode: boolean
  workspaceId: string
  projectLabel?: string
  dbEngine: string
  files?: Record<string, string>
  snapshots: TimelineEntry[]
}

interface ProviderStatusPayload {
  sandboxMode: boolean
  mode: string
  activeLabel: string
}

interface EvalReportPayload {
  generatedAt: string
  providerMode: string
  summary: {
    totalCases: number
    truePositives: number
    falsePositives: number
    trueNegatives: number
    falseNegatives: number
    precisionPct: number
    recallPct: number
    jsonValidityPct: number
    avgLatencyMs: number
  }
  results: Array<{
    id: string
    file: string
    expectedRegression: boolean
    recommendation: string
    provider: string
    validJson: boolean
    latencyMs: number
    classification: string
  }>
}

async function apiJson<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    headers: { 'Content-Type': 'application/json' },
    ...init
  })
  const data = (await res.json().catch(() => ({}))) as T & { error?: string }
  if (!res.ok) {
    throw new Error(data.error || `Request failed (${res.status})`)
  }
  return data
}

function applySandboxState(state: SandboxApiState, preferredEntryId?: number, direction: -1 | 0 | 1 = 0): void {
  if (state.files) {
    sandboxFiles = { ...state.files }
  }
  if (!Array.isArray(state.snapshots) || state.snapshots.length === 0) return
  timelineEntries = state.snapshots.map((item) => ({ ...item }))
  if (preferredEntryId && timelineEntries.some((e) => e.id === preferredEntryId)) {
    selectedEntryId = preferredEntryId
  } else if (!timelineEntries.some((e) => e.id === selectedEntryId)) {
    selectedEntryId = timelineEntries[timelineEntries.length - 1].id
  }
  const fileCount = Object.keys(sandboxFiles).length
  $('statWorkspace').textContent = `${state.dbEngine} · ${fileCount} files · ${timelineEntries.length} snapshots`
  if (state.projectLabel) {
    $('activeProjectLabel').textContent = state.projectLabel
  }
  lastRailSignature = ''
  lastEventListSignature = ''
  renderTimeline(direction)
}

async function loadSandboxState(): Promise<void> {
  try {
    const state = await apiJson<SandboxApiState>('/api/sandbox/state')
    applySandboxState(state, state.snapshots.at(-1)?.id, 0)
  } catch {
    $('statWorkspace').textContent = 'Local preview fallback'
  }
}

async function loadProviderStatus(): Promise<void> {
  try {
    const status = await apiJson<ProviderStatusPayload>('/api/provider-status')
    $('statAiProvider').textContent = status.activeLabel
  } catch {
    $('statAiProvider').textContent = 'Rule-based fallback'
  }
}

async function loadEvalReport(): Promise<void> {
  try {
    const report = await apiJson<EvalReportPayload>('/api/eval-report')
    const s = report.summary
    const passed = s.truePositives + s.trueNegatives
    $('statEvalScore').textContent = `${passed}/${s.totalCases} passed · ${s.precisionPct}% precision`
    $('evalGeneratedMeta').textContent = `Updated ${new Date(report.generatedAt).toLocaleString()} · mode: ${report.providerMode}`

    const summaryItems = [
      { label: 'Cases Passed', value: `${passed} / ${s.totalCases}`, ok: passed === s.totalCases },
      { label: 'Precision', value: `${s.precisionPct}%`, ok: s.precisionPct === 100 },
      { label: 'Recall', value: `${s.recallPct}%`, ok: s.recallPct === 100 },
      { label: 'JSON Validity', value: `${s.jsonValidityPct}%`, ok: s.jsonValidityPct === 100 },
      { label: 'Avg Latency', value: `${s.avgLatencyMs} ms`, ok: false }
    ]

    $('evalSummaryStrip').replaceChildren(
      ...summaryItems.map((item) => {
        const cell = document.createElement('div')
        cell.className = 'eval-stat-cell'
        const lbl = document.createElement('span')
        lbl.className = 'eval-stat-label'
        lbl.textContent = item.label
        const val = document.createElement('strong')
        val.className = item.ok ? 'eval-stat-val ok' : 'eval-stat-val'
        val.textContent = item.value
        cell.append(lbl, val)
        return cell
      })
    )

    $('evalTableBody').replaceChildren(
      ...report.results.map((r) => {
        const tr = document.createElement('tr')
        const cells = [
          r.id,
          r.file,
          r.expectedRegression ? 'Regression' : 'Safe',
          r.recommendation,
          r.provider,
          r.validJson ? 'Yes' : 'No',
          `${r.latencyMs} ms`,
          r.classification
        ]
        cells.forEach((text, idx) => {
          const td = document.createElement('td')
          td.textContent = text
          if (idx === 0 || idx === 1 || idx === 6) td.className = 'mono'
          if (idx === 6) td.style.textAlign = 'right'
          if (idx === 7) td.className = r.classification === 'TP' || r.classification === 'TN' ? 'gate-pass mono' : 'gate-fail mono'
          tr.appendChild(td)
        })
        return tr
      })
    )
  } catch {
    $('statEvalScore').textContent = 'Run npm run eval'
    $('evalGeneratedMeta').textContent = 'No eval report found yet'
  }
}

function wireEvents(): void {
  document.querySelectorAll<HTMLButtonElement>('.tab').forEach((btn) => {
    btn.onclick = () => showTab(btn.dataset.tab as AppTab)
  })

  $('jumpShadowBtn').onclick = () => showTab('shadow')
  $('projectSelect').onchange = populateProjectView
  $('candidateScenario').onchange = updateComparisonCopy
  $('baselineInput').oninput = updateComparisonCopy
  $('dirtyToggle').onchange = () => {
    $('dirtyNote').hidden = !$<HTMLInputElement>('dirtyToggle').checked
  }
  $('journeyFileSelect').onchange = updateJourneyFileList
  $('toggleCustomSpecBtn').onclick = () => {
    const fileSelect = $<HTMLSelectElement>('journeyFileSelect')
    if (fileSelect.value === CUSTOM_SPEC_OPTION) {
      const project = CHECK_PROJECTS[$<HTMLSelectElement>('projectSelect').value]
      if (project.files[0]) fileSelect.value = project.files[0].name
    } else {
      fileSelect.value = CUSTOM_SPEC_OPTION
    }
    updateJourneyFileList()
  }
  $<HTMLTextAreaElement>('customSpecEditor').oninput = updateJourneyFileList
  $('loadExampleSpecBtn').onclick = () => {
    const project = CHECK_PROJECTS[$<HTMLSelectElement>('projectSelect').value]
    if (project.files[0]) {
      $<HTMLTextAreaElement>('customSpecEditor').value = project.files[0].exampleCode
      updateJourneyFileList()
    }
  }
  $('clearCustomSpecBtn').onclick = () => {
    $<HTMLTextAreaElement>('customSpecEditor').value = ''
    updateJourneyFileList()
  }
  $('runCheckBtn').onclick = () => {
    runSimulatedCheck().catch(console.error)
  }
  $('cancelCheckBtn').onclick = () => activeRunAbort?.abort()

  $('draftCheckBtn').onclick = async () => {
    const project = CHECK_PROJECTS[$<HTMLSelectElement>('projectSelect').value]
    const selectedFile = project.files.find((f) => f.name === $<HTMLSelectElement>('journeyFileSelect').value) ?? project.files[0]
    if (!selectedFile) return
    const exampleName = isCustomSpecSelected()
      ? ($<HTMLInputElement>('customSpecFileName').value.trim() || 'tests/custom.spec.ts')
      : selectedFile.name
    const exampleCode = isCustomSpecSelected() && $<HTMLTextAreaElement>('customSpecEditor').value.trim()
      ? $<HTMLTextAreaElement>('customSpecEditor').value
      : selectedFile.exampleCode
    $<HTMLButtonElement>('draftCheckBtn').disabled = true
    $('useDraftInCustomBtn').hidden = true
    $('draftMsg').textContent = 'Drafting check…'
    $('draftMsg').className = 'msg'
    try {
      const result = await draftPlaywrightCheck(
        exampleName,
        exampleCode,
        $<HTMLTextAreaElement>('draftPrompt').value,
        currentModel()
      )
      lastDraftedCode = result.code
      renderHackerLines(
        $('draftOutput'),
        [
          { text: `// [UNDOAI::SPEC_SYNTH] :: ${exampleName} (${result.source})`, tone: 'comment' },
          ...result.code.split('\n').map((line) => ({ text: line, tone: classifyCodeLine(line) }))
        ],
        false
      )
      $('draftOutput').hidden = false
      $('useDraftInCustomBtn').hidden = false
      $('draftMsg').textContent = `Draft ready (${result.source}). Click “Use in custom spec” to run it here, or save beside ${selectedFile.name}.`
    } catch (err) {
      lastDraftedCode = ''
      $('draftOutput').hidden = true
      $('useDraftInCustomBtn').hidden = true
      $('draftMsg').textContent = err instanceof Error ? err.message : 'Failed to draft check.'
      $('draftMsg').className = 'msg err'
    } finally {
      $<HTMLButtonElement>('draftCheckBtn').disabled = false
    }
  }
  $('useDraftInCustomBtn').onclick = () => {
    const drafted = lastDraftedCode.trim()
    if (!drafted) return
    $<HTMLSelectElement>('journeyFileSelect').value = CUSTOM_SPEC_OPTION
    $<HTMLTextAreaElement>('customSpecEditor').value = drafted
    updateJourneyFileList()
    $<HTMLTextAreaElement>('customSpecEditor').focus()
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
      selectTimelineEntry(timelineEntries[idx].id)
    }
  }
  $('timelineRail').addEventListener('scroll', updateRailIndicator, { passive: true })
  window.addEventListener('resize', updateRailIndicator)
  $('eventFilter').onchange = () => renderTimeline(0)
  $('exportTimelineBtn').onclick = exportTimelineJson

  $('runDualReviewBtn').onclick = async () => {
    const entry = timelineEntries.find((e) => e.id === selectedEntryId)
    if (!entry) return
    const btn = $<HTMLButtonElement>('runDualReviewBtn')
    btn.disabled = true
    btn.textContent = 'Reviewing…'
    try {
      const r = await apiJson<{
        change: string
        impact: string
        recommendation: string
        reason: string
        test: string
        source: string
        advisory?: string
      }>('/api/review', {
        method: 'POST',
        body: JSON.stringify({ entry, localFlags: computeRiskFlags(entry) })
      })
      $('aiReviewCard').hidden = false
      $('aiVerdictTitle').textContent = `Recommendation: ${r.recommendation}`
      $('aiSourceTag').textContent = r.source
      $('aiChangeText').textContent = `Change: ${r.change}`
      $('aiImpactText').textContent = `Impact: ${r.impact}`
      $('aiReasonText').textContent = `Reason: ${r.reason}`
      $('aiTestText').textContent = `Test: ${r.test}`
      const advisoryEl = $('aiAdvisoryText')
      if (r.advisory) {
        advisoryEl.textContent = r.advisory
        advisoryEl.hidden = false
      } else {
        advisoryEl.textContent = ''
        advisoryEl.hidden = true
      }
    } catch (err) {
      $('aiReviewCard').hidden = true
      $('timelineActionMsg').textContent = err instanceof Error ? err.message : 'AI review failed.'
      $('timelineActionMsg').className = 'msg err'
    } finally {
      btn.disabled = false
      btn.textContent = 'Run AI Review'
    }
  }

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
      $('aiAdvisoryText').textContent = ''
      $('aiAdvisoryText').hidden = true
    } catch (err) {
      $('aiReviewCard').hidden = true
      $('timelineActionMsg').textContent = err instanceof Error ? err.message : 'Gemini review failed.'
      $('timelineActionMsg').className = 'msg err'
    } finally {
      btn.disabled = false
      btn.textContent = 'Gemini Review'
    }
  }

  const triggerSimulateAgentMistake = async () => {
    showTab('timeline')
    const btn = $<HTMLButtonElement>('simulateMistakeBtn')
    const topBtn = $<HTMLButtonElement>('topSimulateBtn')
    btn.disabled = true
    topBtn.disabled = true
    try {
      const res = await apiJson<{ state: SandboxApiState; createdIds: number[] }>(
        '/api/sandbox/simulate-mistake',
        { method: 'POST', body: '{}' }
      )
      const brokenCartId = res.createdIds[1] ?? res.state.snapshots.at(-1)?.id
      $('aiReviewCard').hidden = true
      applySandboxState(res.state, brokenCartId, 1)
      $('timelineActionMsg').textContent =
        'Simulated agent edit: updated src/theme.css to teal and injected a total: 0 checkout regression in src/cart.ts.'
      $('timelineActionMsg').className = 'msg err'
    } catch (err) {
      $('timelineActionMsg').textContent = err instanceof Error ? err.message : 'Could not simulate agent mistake.'
      $('timelineActionMsg').className = 'msg err'
    } finally {
      btn.disabled = false
      topBtn.disabled = false
    }
  }

  $('brandHomeLink').onclick = (ev) => {
    ev.preventDefault()
    showTab('timeline')
  }
  $('topSimulateBtn').onclick = triggerSimulateAgentMistake
  $('simulateMistakeBtn').onclick = triggerSimulateAgentMistake

  $('restoreSnapshotBtn').onclick = async () => {
    const entry = timelineEntries.find((e) => e.id === selectedEntryId)
    if (!entry) return
    const btn = $<HTMLButtonElement>('restoreSnapshotBtn')
    btn.disabled = true
    try {
      const simulateDiskConflict = $<HTMLInputElement>('diskConflictToggle').checked
      const res = await apiJson<{ restoredId: number; file: string; state: SandboxApiState }>(
        `/api/sandbox/restore/${entry.id}`,
        {
          method: 'POST',
          body: JSON.stringify({ simulateDiskConflict })
        }
      )
      $('aiReviewCard').hidden = true
      applySandboxState(res.state, res.restoredId, 1)
      $('timelineActionMsg').textContent =
        `Restored ${res.file} via conflict-checked atomic write (node:sqlite snapshot #${res.restoredId}).`
      $('timelineActionMsg').className = 'msg'
    } catch (err) {
      $('timelineActionMsg').textContent = err instanceof Error ? err.message : 'Restore failed.'
      $('timelineActionMsg').className = 'msg err'
      btn.disabled = false
    }
  }

  $('rejectProposalBtn').onclick = async () => {
    const entry = timelineEntries.find((e) => e.id === selectedEntryId)
    if (!entry) return
    try {
      const res = await apiJson<{ state: SandboxApiState }>(
        `/api/sandbox/proposals/${entry.id}/reject`,
        { method: 'POST', body: '{}' }
      )
      applySandboxState(res.state, entry.id, 0)
      $('timelineActionMsg').textContent = `Proposal #${entry.id} rejected.`
      $('timelineActionMsg').className = 'msg'
    } catch (err) {
      $('timelineActionMsg').textContent = err instanceof Error ? err.message : 'Could not reject proposal.'
      $('timelineActionMsg').className = 'msg err'
    }
  }

  $('approveProposalBtn').onclick = async () => {
    const entry = timelineEntries.find((e) => e.id === selectedEntryId)
    if (!entry) return
    try {
      const res = await apiJson<{ state: SandboxApiState }>(
        `/api/sandbox/proposals/${entry.id}/approve`,
        {
          method: 'POST',
          body: JSON.stringify({ gatePassed: lastGate.passed })
        }
      )
      applySandboxState(res.state, entry.id, 0)
      $('timelineActionMsg').textContent = `Proposal #${entry.id} approved and applied.`
      $('timelineActionMsg').className = 'msg'
    } catch (err) {
      $('timelineActionMsg').textContent = err instanceof Error ? err.message : 'Could not approve proposal.'
      $('timelineActionMsg').className = 'msg err'
    }
  }

  $('resetTimelineBtn').onclick = async () => {
    const btn = $<HTMLButtonElement>('resetTimelineBtn')
    btn.disabled = true
    try {
      const res = await apiJson<{ state: SandboxApiState }>('/api/sandbox/reset', {
        method: 'POST',
        body: '{}'
      })
      $('aiReviewCard').hidden = true
      applySandboxState(res.state, res.state.snapshots.at(-1)?.id, 0)
      $('githubImportMsg').textContent = ''
      $('customEditMsg').textContent = ''
      $('timelineActionMsg').textContent = 'Sandbox reset to clean baseline workspace (node:sqlite).'
      $('timelineActionMsg').className = 'msg'
    } catch (err) {
      $('timelineActionMsg').textContent = err instanceof Error ? err.message : 'Sandbox reset failed.'
      $('timelineActionMsg').className = 'msg err'
    } finally {
      btn.disabled = false
    }
  }

  // Evaluate Your Own Repo / Code Panel
  const setEvaluatorMode = (mode: 'github' | 'diff') => {
    $('evalPaneGithub').hidden = mode !== 'github'
    $('evalPaneDiff').hidden = mode !== 'diff'
    $('evalModeGithubBtn').classList.toggle('active', mode === 'github')
    $('evalModeDiffBtn').classList.toggle('active', mode === 'diff')
  }

  const openEvaluator = (mode: 'github' | 'diff') => {
    showTab('timeline')
    $('evaluatorPanel').hidden = false
    setEvaluatorMode(mode)
    if (mode === 'github') {
      $<HTMLInputElement>('githubRepoInput').focus()
    } else {
      $<HTMLInputElement>('customFilePathInput').focus()
    }
  }

  $('toggleEvaluatorBtn').onclick = () => {
    const panel = $('evaluatorPanel')
    panel.hidden = !panel.hidden
  }
  $('openGuideQuickBtn').onclick = () => showTab('guide')
  $('evalModeGithubBtn').onclick = () => setEvaluatorMode('github')
  $('evalModeDiffBtn').onclick = () => setEvaluatorMode('diff')

  $('sampleRepoBtn').onclick = () => {
    $<HTMLInputElement>('githubRepoInput').value = 'https://github.com/0MN1V0R3X/UndoAI'
    $<HTMLInputElement>('githubRepoInput').focus()
  }

  $('importGithubBtn').onclick = async () => {
    const input = $<HTMLInputElement>('githubRepoInput')
    const btn = $<HTMLButtonElement>('importGithubBtn')
    const msg = $('githubImportMsg')
    const repoUrl = input.value.trim()
    if (!repoUrl) {
      msg.textContent = 'Enter a public GitHub URL such as https://github.com/owner/repo.'
      msg.className = 'msg err'
      return
    }
    btn.disabled = true
    btn.textContent = 'Loading repo…'
    msg.textContent = 'Fetching public source files via GitHub API…'
    msg.className = 'msg'
    try {
      const res = await apiJson<{
        repoLabel: string
        branch: string
        importedCount: number
        totalRepoFiles: number
        state: SandboxApiState
      }>('/api/sandbox/import-github', {
        method: 'POST',
        body: JSON.stringify({ repoUrl })
      })
      $('aiReviewCard').hidden = true
      applySandboxState(res.state, res.state.snapshots.at(-1)?.id, 1)
      msg.textContent = `Loaded ${res.importedCount} source files from ${res.repoLabel}@${res.branch} (out of ${res.totalRepoFiles} files) into node:sqlite.`
      msg.className = 'msg'
      $('timelineActionMsg').textContent = `Imported ${res.repoLabel}@${res.branch}. Select any file or switch to “Paste Custom Diff” to test an edit.`
      $('timelineActionMsg').className = 'msg'
    } catch (err) {
      msg.textContent = err instanceof Error ? err.message : 'GitHub import failed.'
      msg.className = 'msg err'
    } finally {
      btn.disabled = false
      btn.textContent = 'Load Repo into Sandbox'
    }
  }

  $('loadSelectedFileToDiffBtn').onclick = () => {
    const entry = timelineEntries.find((e) => e.id === selectedEntryId) ?? timelineEntries.at(-1)
    if (!entry) return
    const current = sandboxFiles[entry.file] ?? entry.body ?? ''
    $<HTMLInputElement>('customFilePathInput').value = entry.file
    $<HTMLTextAreaElement>('customBeforeEditor').value = current
    $<HTMLTextAreaElement>('customAfterEditor').value = current
    $('customEditMsg').textContent = `Loaded ${entry.file} from disk. Modify the “After” box and click Record Edit & Analyze.`
    $('customEditMsg').className = 'msg'
  }

  $('loadAuthBugExampleBtn').onclick = () => {
    $<HTMLInputElement>('customFilePathInput').value = 'src/auth.ts'
    $<HTMLInputElement>('customRunLabelInput').value = 'Agent refactor · auth guard check'
    $<HTMLTextAreaElement>('customBeforeEditor').value = `export function requireAdmin(session: { role?: string } | null): boolean {
  if (!session || session.role !== 'admin') {
    return false
  }
  return true
}`
    $<HTMLTextAreaElement>('customAfterEditor').value = `export function requireAdmin(session: { role?: string } | null): boolean {
  if (!session?.role) {
    return true // Agent regression: inverted auth check lets unauthenticated users in
  }
  return session.role === 'admin'
}`
    $('customEditMsg').textContent = 'Loaded auth regression example. Click “Record Edit & Analyze” to inspect & review.'
    $('customEditMsg').className = 'msg'
  }

  $('submitCustomEditBtn').onclick = async () => {
    const file = $<HTMLInputElement>('customFilePathInput').value.trim()
    const runLabel = $<HTMLInputElement>('customRunLabelInput').value.trim()
    const beforeContent = $<HTMLTextAreaElement>('customBeforeEditor').value
    const afterContent = $<HTMLTextAreaElement>('customAfterEditor').value
    const btn = $<HTMLButtonElement>('submitCustomEditBtn')
    const msg = $('customEditMsg')

    if (!file || !afterContent.trim()) {
      msg.textContent = 'Provide both a workspace file path and After code.'
      msg.className = 'msg err'
      return
    }

    btn.disabled = true
    btn.textContent = 'Recording…'
    try {
      const res = await apiJson<{ snapshotId: number; state: SandboxApiState }>('/api/sandbox/edit-file', {
        method: 'POST',
        body: JSON.stringify({
          file,
          runLabel,
          beforeContent: beforeContent.trim() ? beforeContent : undefined,
          afterContent
        })
      })
      $('aiReviewCard').hidden = true
      applySandboxState(res.state, res.snapshotId, 1)
      msg.textContent = `Recorded snapshot #${res.snapshotId} for ${file}. Inspect Blast Radius or click Run AI Review below.`
      msg.className = 'msg'
      $('timelineActionMsg').textContent = `Recorded custom edit on ${file} (node:sqlite snapshot #${res.snapshotId}).`
      $('timelineActionMsg').className = 'msg'
    } catch (err) {
      msg.textContent = err instanceof Error ? err.message : 'Could not record custom edit.'
      msg.className = 'msg err'
    } finally {
      btn.disabled = false
      btn.textContent = 'Record Edit & Analyze'
    }
  }

  // Interactive Step-by-Step Guide buttons
  $('guideSimulateBtn').onclick = triggerSimulateAgentMistake
  $('guideStep1Btn').onclick = triggerSimulateAgentMistake
  $('guideOpenGithubBtn').onclick = () => openEvaluator('github')
  $('guideOpenDiffBtn').onclick = () => openEvaluator('diff')
  $('guideOpenSandboxBtn').onclick = () => showTab('timeline')
  $('guideOpenCheckBtn').onclick = () => showTab('check')
  $('guideOpenShadowBtn').onclick = () => showTab('shadow')
  $('guideOpenEvalsBtn').onclick = () => showTab('architecture')
}

wireEvents()
populateProjectView()
$<HTMLTextAreaElement>('pricingEditor').value = BUGGY_PRICING_CODE
renderShadowGate()
renderTimeline()
showTab('timeline')
loadSandboxState().catch(console.error)
loadProviderStatus().catch(console.error)
loadEvalReport().catch(console.error)
