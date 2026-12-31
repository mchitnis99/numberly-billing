'use client'

import { ComposedChart, Bar, Line, XAxis, YAxis, Tooltip, ResponsiveContainer } from 'recharts'
import { Project, fmt } from '../lib/data'
import { BUDGET_YEAR, MONTHS, Budget, budgetBilled, budgetBilledByMonth } from '../lib/budget'

const PRIOR = BUDGET_YEAR - 1
const sum = (ns: number[]) => ns.reduce((s, n) => s + n, 0)

// Project month is "Jan 2027".
function projectsIn(projects: Project[], year: number, months: number) {
  return projects.filter(p => {
    const [mon, yr] = p.month.split(' ')
    const i = MONTHS.indexOf(mon)
    return +yr === year && i >= 0 && i < months
  })
}

function Comparison({ label, rows, count }: {
  label: string
  count?: boolean
  rows: { name: string; current: number | null; prior: number | null; note?: string }[]
}) {
  const show = (n: number | null) => n === null ? '—' : count ? String(n) : fmt(n)
  const head: React.CSSProperties = { fontSize: 10, color: 'var(--text3)', fontWeight: 500, textAlign: 'right', padding: '0 0 0 6px', background: 'transparent', border: 'none', position: 'static', whiteSpace: 'nowrap' }
  const num: React.CSSProperties = { textAlign: 'right', padding: '2px 0 0 6px', border: 'none', fontVariantNumeric: 'tabular-nums', overflow: 'visible' }
  return (
    <div className="metric" style={{ padding: '0.6rem 0.7rem' }}>
      <div className="metric-label">{label}</div>
      <table style={{ width: '100%', minWidth: 0, tableLayout: 'auto', borderCollapse: 'collapse' }}>
        <thead>
          <tr><th style={head} /><th style={head}>{BUDGET_YEAR}</th><th style={head}>{PRIOR}</th><th style={head}>Change</th></tr>
        </thead>
        <tbody>
          {rows.map(r => {
            const change = r.current !== null && r.prior ? (r.current / r.prior - 1) * 100 : null
            return (
              <tr key={r.name}>
                <td style={{ fontSize: 11, color: 'var(--text2)', padding: '2px 0 0', textAlign: 'left', border: 'none' }}>{r.name}</td>
                <td style={{ ...num, fontSize: 14, fontWeight: 600 }} title={r.note}>{show(r.current)}</td>
                <td style={{ ...num, fontSize: 12, color: 'var(--text2)' }}>{show(r.prior)}</td>
                <td style={{ ...num, fontSize: 11, color: change === null ? 'var(--text3)' : change < 0 ? 'var(--red)' : 'var(--green)' }}>
                  {change === null ? '—' : `${change > 0 ? '+' : ''}${Math.round(change)}%`}
                </td>
              </tr>
            )
          })}
        </tbody>
      </table>
    </div>
  )
}

// Booked month by month: last year, this year so far, and what the budget expects.
function BookedChart({ projects, budget }: { projects: Project[]; budget: Budget | null }) {
  const current = String(BUDGET_YEAR), prior = String(PRIOR)
  const plan = budget ? budgetBilledByMonth(budget) : null
  const amount = (year: number, month: number) =>
    sum(projectsIn(projects, year, month + 1).filter(p => p.month.startsWith(MONTHS[month])).map(p => p.amount))
  const data = MONTHS.map((month, i) => ({
    month, [prior]: amount(PRIOR, i), [current]: amount(BUDGET_YEAR, i), Budget: plan ? plan[i] : undefined,
  }))
  const key = (color: string, label: string, line?: boolean) => (
    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
      <span style={{ width: 8, height: line ? 2 : 8, borderRadius: 2, background: color }} />{label}
    </span>
  )
  return (
    <div className="metric" style={{ padding: '0.6rem 0.7rem' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, fontSize: 10, color: 'var(--text2)' }}>
        <span className="metric-label">Booked by month</span>
        <span style={{ display: 'flex', gap: 8, whiteSpace: 'nowrap' }}>
          {key('#888780', prior)}{key('#3987e5', current)}{plan && key('#d95926', 'Budget', true)}
        </span>
      </div>
      <ResponsiveContainer width="100%" height={86}>
        <ComposedChart data={data} margin={{ top: 4, right: 0, bottom: 0, left: 0 }} barGap={1} barCategoryGap="18%">
          <XAxis dataKey="month" interval={0} tick={{ fontSize: 9, fill: 'var(--text3)' }} tickLine={false} axisLine={{ stroke: 'var(--border)' }} height={16} />
          <YAxis width={34} tickCount={3} tickFormatter={(v: number) => v >= 1000 ? `$${Math.round(v / 1000)}k` : `$${v}`} tick={{ fontSize: 9, fill: 'var(--text3)' }} tickLine={false} axisLine={false} />
          <Tooltip formatter={(v) => fmt(Number(v))} contentStyle={{ fontSize: 11, background: 'var(--surface)', border: '0.5px solid var(--border)', borderRadius: 6 }} cursor={{ fill: 'rgba(128,128,128,0.12)' }} />
          <Bar dataKey={prior} fill="#888780" radius={[2, 2, 0, 0]} isAnimationActive={false} />
          <Bar dataKey={current} fill="#3987e5" radius={[2, 2, 0, 0]} isAnimationActive={false} />
          {plan && <Line dataKey="Budget" stroke="#d95926" strokeWidth={2} dot={false} isAnimationActive={false} />}
        </ComposedChart>
      </ResponsiveContainer>
    </div>
  )
}

export function SummaryCards({ projects, budget, outstanding, readyCount }: {
  projects: Project[]
  budget: Budget | null
  outstanding: number
  readyCount: number
}) {
  // Year to date runs through the current month; before the budget year starts it previews January.
  const now = new Date()
  const through = now.getFullYear() > BUDGET_YEAR ? 12 : now.getFullYear() === BUDGET_YEAR ? now.getMonth() + 1 : 1
  const ytd = through === 1 ? 'YTD (Jan)' : `YTD (Jan–${MONTHS[through - 1]})`
  const full = 'Full year*'

  const booked = (year: number, months: number) => sum(projectsIn(projects, year, months).map(p => p.amount))
  const count = (year: number, months: number) => projectsIn(projects, year, months).length

  return (
    <div className="summary-cards">
      <style>{`
        .summary-cards { display: grid; grid-template-columns: minmax(0,3fr) minmax(0,3fr) minmax(0,2.5fr) minmax(0,1.2fr); gap: 8px; margin: 1rem 0; }
        @media (max-width: 960px) { .summary-cards { grid-template-columns: 1fr; } }
      `}</style>
      <Comparison label="Booked" rows={[
        { name: ytd, current: booked(BUDGET_YEAR, through), prior: booked(PRIOR, through) },
        { name: full, current: budget ? budgetBilled(budget) : null, prior: booked(PRIOR, 12), note: `${BUDGET_YEAR} budget` },
      ]} />
      <BookedChart projects={projects} budget={budget} />
      <Comparison label="Projects" count rows={[
        { name: ytd, current: count(BUDGET_YEAR, through), prior: count(PRIOR, through) },
        { name: full, current: null, prior: count(PRIOR, 12), note: 'No budget for project counts' },
      ]} />
      <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
        <div className="metric" style={{ flex: 1, padding: '6px 12px' }}><div className="metric-label">Outstanding</div><div className="metric-value amber">{fmt(outstanding)}</div></div>
        <div className="metric" style={{ flex: 1, padding: '6px 12px' }}><div className="metric-label">Ready to bill</div><div className="metric-value amber">{readyCount}</div></div>
      </div>
      <div style={{ gridColumn: '1 / -1', fontSize: 10, color: 'var(--text3)' }}>*{BUDGET_YEAR} full year is the budget. {PRIOR} is actual.</div>
    </div>
  )
}
