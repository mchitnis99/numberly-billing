'use client'

import { Project, fmt } from '../lib/data'
import { BUDGET_YEAR, MONTHS, Budget, Mercury, bankActuals, budgetBilled } from '../lib/budget'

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

export function SummaryCards({ projects, budget, mercury, outstanding, readyCount }: {
  projects: Project[]
  budget: Budget | null
  mercury: Mercury | null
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

  const bank = budget && mercury ? bankActuals(mercury, budget) : null
  const collectedNow = bank && bank.hasData.slice(0, through).some(Boolean)
    ? sum(MONTHS.slice(0, through).map((_, i) => bank.upwork[i] + bank.stripe[i] + bank.bank[i]))
    : null
  const collectedPrior = budget?.priorMonthlyRevenue ? sum(budget.priorMonthlyRevenue.slice(0, through)) : null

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
      <Comparison label="Collected (before fees)" rows={[
        { name: ytd, current: collectedNow, prior: collectedPrior, note: 'From your Mercury upload' },
        { name: full, current: budget ? budget.totalRevenue.total : null, prior: budget?.priorRevenue || null, note: `${BUDGET_YEAR} budget` },
      ]} />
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
