import { createRoot, type Root } from 'react-dom/client'
import {
  Area,
  CartesianGrid,
  ComposedChart,
  Line,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis
} from 'recharts'

export interface MetricRunPoint {
  label: string
  sha: string
  successRate: number
  coverage: number
  verdict: 'passed' | 'regression' | 'inconclusive'
  specName?: string
}

interface ChartProps {
  projectLabel: string
  points: MetricRunPoint[]
}

function CustomTooltip({
  active,
  payload,
  label
}: {
  active?: boolean
  payload?: Array<{ payload: MetricRunPoint }>
  label?: string
}) {
  if (!active || !payload?.length) return null
  const point = payload[0].payload
  const isErr = point.verdict === 'regression'
  const isWarn = point.verdict === 'inconclusive'
  const rateClamped = Math.max(0, Math.min(100, point.successRate))
  const covClamped = Math.max(0, Math.min(100, point.coverage))

  return (
    <div
      key={`${point.label}-${point.sha}-${point.verdict}`}
      className={`metrics-tooltip${isErr ? ' is-err' : isWarn ? ' is-warn' : ''}`}
    >
      <div className="metrics-tooltip-head">
        <span className="metrics-tooltip-title">{label}</span>
        <code>{point.sha}</code>
      </div>

      <div className="tooltip-metric-block">
        <div className="metrics-tooltip-row">
          <span>Test success rate</span>
          <strong className={isErr ? 'metric-err-text' : isWarn ? 'metric-warn-text' : 'metric-ok-text'}>
            {rateClamped}%
          </strong>
        </div>
        <div className="tooltip-progress-track" aria-hidden="true">
          <div
            className={`tooltip-progress-fill ${isErr ? 'fill-err' : isWarn ? 'fill-warn' : 'fill-ok'}`}
            style={{ ['--target-pct' as string]: `${rateClamped}%` }}
          />
        </div>
      </div>

      <div className="tooltip-metric-block">
        <div className="metrics-tooltip-row">
          <span>Code coverage</span>
          <strong className="metric-cov-text">{covClamped}%</strong>
        </div>
        <div className="tooltip-progress-track" aria-hidden="true">
          <div
            className="tooltip-progress-fill fill-cov"
            style={{ ['--target-pct' as string]: `${covClamped}%` }}
          />
        </div>
      </div>

      <div className="metrics-tooltip-foot">
        <span>Gate status</span>
        <strong className={`tooltip-verdict ${isErr ? 'metric-err-text' : isWarn ? 'metric-warn-text' : 'metric-ok-text'}`}>
          <i className={`tooltip-status-dot ${isErr ? 'dot-err' : isWarn ? 'dot-warn' : 'dot-ok'}`} />
          {point.verdict.toUpperCase()}
        </strong>
      </div>
      {point.specName && <div className="tooltip-spec-meta">{point.specName}</div>}
    </div>
  )
}

function CheckMetricsChart({ projectLabel, points }: ChartProps) {
  const latest = points[points.length - 1]
  const prev = points.length > 1 ? points[points.length - 2] : latest
  const rateDelta = latest && prev ? latest.successRate - prev.successRate : 0
  const covDelta = latest && prev ? latest.coverage - prev.coverage : 0
  const latestErr = latest?.verdict === 'regression'

  return (
    <div className="metrics-chart-inner">
      <div className="row between metrics-header">
        <div>
          <span className="tag">Telemetry Breakdown · Recharts</span>
          <h3 style={{ margin: '4px 0 0' }}>Test Success Rate &amp; Code Coverage Over Time</h3>
          <p className="muted small-note" style={{ margin: '2px 0 0' }}>
            {projectLabel} · {points.length} recorded verification runs
          </p>
        </div>
        {latest && (
          <div className="metrics-kpis">
            <div className={`kpi-chip${latestErr ? ' is-err' : ''}`}>
              <span className="kpi-label">PASS RATE</span>
              <strong className={latestErr ? 'metric-err-text' : 'metric-ok-text'}>
                {latest.successRate}%
              </strong>
              <small className={rateDelta < 0 ? 'metric-err-text' : 'muted'}>
                {rateDelta >= 0 ? `+${rateDelta}%` : `${rateDelta}%`} vs prev
              </small>
            </div>
            <div className="kpi-chip">
              <span className="kpi-label">COVERAGE</span>
              <strong className="metric-cov-text">{latest.coverage}%</strong>
              <small className={covDelta < 0 ? 'metric-err-text' : 'muted'}>
                {covDelta >= 0 ? `+${covDelta}%` : `${covDelta}%`} vs prev
              </small>
            </div>
          </div>
        )}
      </div>

      <div className="metrics-legend">
        <span>
          <i className="legend-swatch swatch-mint" /> Test Success Rate (%)
        </span>
        <span>
          <i className="legend-swatch swatch-violet" /> Code Coverage (%)
        </span>
        <span>
          <i className="legend-swatch swatch-err" /> Regression Run
        </span>
      </div>

      <div className="metrics-canvas">
        <ResponsiveContainer width="100%" height={230}>
          <ComposedChart data={points} margin={{ top: 10, right: 14, left: -12, bottom: 2 }}>
            <defs>
              <linearGradient id="undoaiSuccessGrad" x1="0" y1="0" x2="0" y2="1">
                <stop offset="5%" stopColor="#39ff9e" stopOpacity={0.34} />
                <stop offset="95%" stopColor="#39ff9e" stopOpacity={0.02} />
              </linearGradient>
            </defs>
            <CartesianGrid stroke="#1c2a24" strokeDasharray="3 3" vertical={false} />
            <XAxis
              dataKey="label"
              stroke="#7e948a"
              tick={{ fill: '#8fa99d', fontSize: 11, fontFamily: 'Consolas, monospace' }}
              tickLine={false}
              axisLine={{ stroke: '#23352d' }}
            />
            <YAxis
              domain={[0, 100]}
              unit="%"
              stroke="#7e948a"
              tick={{ fill: '#8fa99d', fontSize: 11, fontFamily: 'Consolas, monospace' }}
              tickLine={false}
              axisLine={false}
            />
            <Tooltip
              content={<CustomTooltip />}
              cursor={{ stroke: '#39ff9e', strokeWidth: 1, strokeDasharray: '4 4', strokeOpacity: 0.45 }}
              isAnimationActive={true}
              animationDuration={200}
              animationEasing="ease-out"
            />
            <Area
              type="monotone"
              dataKey="successRate"
              name="Test Success Rate"
              stroke="#39ff9e"
              strokeWidth={2.4}
              fill="url(#undoaiSuccessGrad)"
              dot={(props: { cx?: number; cy?: number; payload?: MetricRunPoint; index?: number }) => {
                const { cx, cy, payload, index } = props
                if (typeof cx !== 'number' || typeof cy !== 'number') return <g key={index} />
                const isErr = payload?.verdict === 'regression'
                const isWarn = payload?.verdict === 'inconclusive'
                const fill = isErr ? '#ff4d5e' : isWarn ? '#ffc471' : '#39ff9e'
                return (
                  <circle
                    key={`dot-sr-${index}`}
                    cx={cx}
                    cy={cy}
                    r={isErr ? 5.5 : 4}
                    fill={fill}
                    stroke="#060c09"
                    strokeWidth={2}
                  />
                )
              }}
              activeDot={{ r: 6, stroke: '#060c09', strokeWidth: 2, fill: '#61e0bc' }}
              isAnimationActive={true}
              animationDuration={420}
            />
            <Line
              type="monotone"
              dataKey="coverage"
              name="Code Coverage"
              stroke="#c6b6ff"
              strokeWidth={2.2}
              strokeDasharray="5 3"
              dot={{ r: 3.5, fill: '#c6b6ff', stroke: '#060c09', strokeWidth: 1.5 }}
              activeDot={{ r: 5.5, fill: '#c6b6ff', stroke: '#060c09', strokeWidth: 2 }}
              isAnimationActive={true}
              animationDuration={480}
            />
          </ComposedChart>
        </ResponsiveContainer>
      </div>
    </div>
  )
}

const roots = new WeakMap<HTMLElement, Root>()

export function renderCheckMetricsChart(
  container: HTMLElement,
  projectLabel: string,
  points: MetricRunPoint[]
): void {
  let root = roots.get(container)
  if (!root) {
    root = createRoot(container)
    roots.set(container, root)
  }
  root.render(<CheckMetricsChart projectLabel={projectLabel} points={points} />)
}
