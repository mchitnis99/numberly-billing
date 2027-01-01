'use client'

import { ComposedChart, Bar, Line, XAxis, YAxis, Tooltip, ResponsiveContainer } from 'recharts'
import { Project, fmt, remainingBalance } from '../lib/data'
import { pendingInvoiceLines } from '../lib/collect'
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

function Comparison({ label, rows, count, large }: {
  label: string
  large?: boolean
  count?: boolean
  rows: { name: string; current: number | null; prior: number | null; note?: string }[]
}) {
  const show = (n: number | null) => n === null ? '—' : count ? String(n) : fmt(n)
  if (large) {
    return (
      <div className="metric" style={{ padding: '0.9rem 1rem' }}>
        <div className="metric-label">{label}</div>
        {rows.map(r => (
          <div key={r.name} style={{ marginTop: 14 }} title={r.note}>
            <div style={{ fontSize: 11, color: 'var(--text3)' }}>{r.name}</div>
            <Headline value={show(r.current)} current={r.current ?? 0} prior={r.current === null ? 0 : r.prior ?? 0} priorText={`${show(r.prior)} in ${PRIOR}`} />
          </div>
        ))}
      </div>
    )
  }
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
function BookedChart({ projects, budget, big }: { projects: Project[]; budget: Budget | null; big?: boolean }) {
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
    <div className="metric" style={{ padding: big ? '0.9rem 1rem' : '0.6rem 0.7rem', gridColumn: big ? '1 / -1' : undefined }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, fontSize: big ? 12 : 10, color: 'var(--text2)' }}>
        <span className="metric-label">Booked by month</span>
        <span style={{ display: 'flex', gap: 8, whiteSpace: 'nowrap' }}>
          {key('#888780', prior)}{key('#3987e5', current)}{plan && key('#d95926', 'Budget', true)}
        </span>
      </div>
      <ResponsiveContainer width="100%" height={big ? 230 : 86}>
        <ComposedChart data={data} margin={{ top: 4, right: 0, bottom: 0, left: 0 }} barGap={2} barCategoryGap={big ? '24%' : '18%'}>
          <XAxis dataKey="month" interval={0} tick={{ fontSize: big ? 11 : 9, fill: 'var(--text3)' }} tickLine={false} axisLine={{ stroke: 'var(--border)' }} height={big ? 22 : 16} />
          <YAxis width={big ? 40 : 34} tickCount={big ? 5 : 3} tickFormatter={(v: number) => v >= 1000 ? `$${Math.round(v / 1000)}k` : `$${v}`} tick={{ fontSize: big ? 11 : 9, fill: 'var(--text3)' }} tickLine={false} axisLine={false} />
          <Tooltip formatter={(v) => fmt(Number(v))} contentStyle={{ fontSize: 11, background: 'var(--surface)', border: '0.5px solid var(--border)', borderRadius: 6 }} cursor={{ fill: 'rgba(128,128,128,0.12)' }} />
          <Bar dataKey={prior} fill="#888780" radius={big ? [4, 4, 0, 0] : [2, 2, 0, 0]} isAnimationActive={false} />
          <Bar dataKey={current} fill="#3987e5" radius={big ? [4, 4, 0, 0] : [2, 2, 0, 0]} isAnimationActive={false} />
          {plan && <Line dataKey="Budget" stroke="#d95926" strokeWidth={2} dot={false} isAnimationActive={false} />}
        </ComposedChart>
      </ResponsiveContainer>
    </div>
  )
}

// A headline figure with its change against the same period last year.
function Headline({ value, current, prior, priorText }: { value: string; current: number; prior: number; priorText: string }) {
  const change = prior ? Math.round((current / prior - 1) * 100) : null
  return (
    <div style={{ margin: '2px 0 10px' }}>
      <div style={{ fontSize: 34, fontWeight: 700, lineHeight: 1.15, letterSpacing: '-0.02em' }}>{value}</div>
      <div style={{ fontSize: 12, color: 'var(--text2)' }}>
        {change !== null && <b style={{ color: change < 0 ? 'var(--red)' : 'var(--green)' }}>{change < 0 ? '▼' : '▲'} {Math.abs(change)}% </b>}
        vs {priorText}
      </div>
    </div>
  )
}

// Bars that share one scale, so their lengths compare directly.
function Bars({ title, rows, format }: {
  title: string
  format: (n: number) => string
  rows: { name: string; value: number | null; color: string }[]
}) {
  const max = Math.max(1, ...rows.map(r => r.value ?? 0))
  return (
    <div style={{ marginTop: 10 }}>
      <div style={{ fontSize: 11, color: 'var(--text3)', marginBottom: 4 }}>{title}</div>
      {rows.map(r => (
        <div key={r.name} style={{ display: 'grid', gridTemplateColumns: '74px minmax(0,1fr) auto', gap: 8, alignItems: 'center', fontSize: 12, marginBottom: 4 }}>
          <span style={{ color: 'var(--text2)' }}>{r.name}</span>
          <span style={{ height: 10 }}>
            <span style={{ display: 'block', height: '100%', width: `${(r.value ?? 0) / max * 100}%`, minWidth: r.value ? 3 : 0, background: r.color, borderRadius: '0 4px 4px 0' }} />
          </span>
          <span style={{ fontWeight: 600, fontVariantNumeric: 'tabular-nums', minWidth: 56, textAlign: 'right' }}>{r.value === null ? '—' : format(r.value)}</span>
        </div>
      ))}
    </div>
  )
}

// What is still owed, by how far along it is. The parts add up to the outstanding total.
function OutstandingCard({ projects, outstanding }: { projects: Project[]; outstanding: number }) {
  const sent = new Map<Project, { late: number; recent: number }>()
  pendingInvoiceLines(projects).forEach(l => {
    const row = sent.get(l.project) || { late: 0, recent: 0 }
    row[(l.days ?? 0) > 30 ? 'late' : 'recent'] += l.invoice.amt
    sent.set(l.project, row)
  })
  let late = 0, recent = 0, unsent = 0, bad = 0
  projects.forEach(p => {
    const owed = remainingBalance(p)
    if (p.badDebt) { bad += owed; return }
    const row = sent.get(p)
    const over = Math.min(owed, row?.late ?? 0)
    const under = Math.min(owed - over, row?.recent ?? 0)
    late += over; recent += under; unsent += owed - over - under
  })
  const parts = [
    { name: 'Invoiced, over 30 days', value: late, color: '#d95926' },
    { name: 'Invoiced, 30 days or less', value: recent, color: '#3987e5' },
    { name: 'Not yet invoiced', value: unsent, color: '#888780' },
    { name: 'Bad debt', value: bad, color: 'var(--red)' },
  ].filter(p => p.value > 0.5)
  return (
    <div className="metric" style={{ padding: '0.9rem 1rem' }}>
      <div className="metric-label">Outstanding</div>
      <div style={{ fontSize: 34, fontWeight: 700, lineHeight: 1.15, letterSpacing: '-0.02em', color: 'var(--amber)', margin: '2px 0 12px' }}>{fmt(outstanding)}</div>
      <div style={{ display: 'flex', gap: 2, height: 14, borderRadius: 4, overflow: 'hidden', marginBottom: 10 }}>
        {parts.map(p => <span key={p.name} title={`${p.name}: ${fmt(p.value)}`} style={{ flexGrow: p.value, flexBasis: 0, background: p.color }} />)}
      </div>
      {parts.map(p => (
        <div key={p.name} style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12, marginBottom: 4 }}>
          <span style={{ width: 8, height: 8, borderRadius: 2, background: p.color, flex: 'none' }} />
          <span style={{ color: 'var(--text2)' }}>{p.name}</span>
          <span style={{ marginLeft: 'auto', fontWeight: 600, fontVariantNumeric: 'tabular-nums' }}>{fmt(p.value)}</span>
        </div>
      ))}
    </div>
  )
}

export function SummaryCards({ projects, budget, outstanding, readyCount, big, large }: {
  big?: boolean   // the visual KPI cards
  large?: boolean // the table cards, at the KPI cards' size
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

  if (big) {
    const now27 = booked(BUDGET_YEAR, through), then26 = booked(PRIOR, through)
    const period = through === 1 ? 'Jan' : `Jan–${MONTHS[through - 1]}`
    const plan = budget ? budgetBilled(budget) : null
    const years = [{ name: String(BUDGET_YEAR), color: '#3987e5' }, { name: String(PRIOR), color: '#888780' }]
    return (
      <div className="summary-cards big">
        <style>{`
          .summary-cards.big { display: grid; grid-template-columns: minmax(0,3fr) minmax(0,3fr) minmax(0,3fr) minmax(0,1.6fr); gap: 10px; margin: 1rem 0 0; }
          @media (max-width: 960px) { .summary-cards.big { grid-template-columns: 1fr; } }
        `}</style>
        <div className="metric" style={{ padding: '0.9rem 1rem' }}>
          <div className="metric-label">Booked · {BUDGET_YEAR} {period}</div>
          <Headline value={fmt(now27)} current={now27} prior={then26} priorText={`${fmt(then26)} in ${period} ${PRIOR}`} />
          <Bars title="Year to date" format={fmt} rows={[{ ...years[0], value: now27 }, { ...years[1], value: then26 }]} />
          <Bars title="Full year" format={fmt} rows={[{ name: `${BUDGET_YEAR} budget`, color: '#d95926', value: plan }, { ...years[1], value: booked(PRIOR, 12) }]} />
        </div>
        <div className="metric" style={{ padding: '0.9rem 1rem' }}>
          <div className="metric-label">Projects · {BUDGET_YEAR} {period}</div>
          <Headline value={String(count(BUDGET_YEAR, through))} current={count(BUDGET_YEAR, through)} prior={count(PRIOR, through)} priorText={`${count(PRIOR, through)} in ${period} ${PRIOR}`} />
          <Bars title="Year to date" format={String} rows={years.map((y, i) => ({ ...y, value: count(i ? PRIOR : BUDGET_YEAR, through) }))} />
          <Bars title="Full year" format={String} rows={[{ ...years[1], value: count(PRIOR, 12) }]} />
        </div>
        <OutstandingCard projects={projects} outstanding={outstanding} />
        <div className="metric" style={{ padding: '0.9rem 1rem' }}>
          <div className="metric-label">Ready to bill</div>
          <div style={{ fontSize: 34, fontWeight: 700, lineHeight: 1.15, color: 'var(--amber)', marginTop: 2 }}>{readyCount}</div>
          <div style={{ fontSize: 12, color: 'var(--text2)' }}>project{readyCount === 1 ? '' : 's'}</div>
        </div>
        <BookedChart projects={projects} budget={budget} big />
      </div>
    )
  }

  const bookedRows = [
    { name: ytd, current: booked(BUDGET_YEAR, through), prior: booked(PRIOR, through) },
    { name: full, current: budget ? budgetBilled(budget) : null, prior: booked(PRIOR, 12), note: `${BUDGET_YEAR} budget` },
  ]
  const projectRows = [
    { name: ytd, current: count(BUDGET_YEAR, through), prior: count(PRIOR, through) },
    { name: full, current: null, prior: count(PRIOR, 12), note: 'No budget for project counts' },
  ]
  const footnote = <div style={{ gridColumn: '1 / -1', fontSize: 10, color: 'var(--text3)' }}>*{BUDGET_YEAR} full year is the budget. {PRIOR} is actual.</div>

  if (large) {
    const figure: React.CSSProperties = { fontSize: 34, fontWeight: 700, lineHeight: 1.15, color: 'var(--amber)', marginTop: 2 }
    return (
      <div className="summary-cards large">
        <style>{`
          .summary-cards.large { display: grid; grid-template-columns: minmax(0,3fr) minmax(0,3fr) minmax(0,3fr) minmax(0,1.6fr); gap: 10px; margin: 1rem 0 0; }
          .summary-cards.large > .metric { min-height: 295px; }
          @media (max-width: 960px) { .summary-cards.large { grid-template-columns: 1fr; } .summary-cards.large > .metric { min-height: 0; } }
        `}</style>
        <Comparison large label="Booked" rows={bookedRows} />
        <Comparison large label="Projects" count rows={projectRows} />
        <div className="metric" style={{ padding: '0.9rem 1rem' }}><div className="metric-label">Outstanding</div><div style={figure}>{fmt(outstanding)}</div></div>
        <div className="metric" style={{ padding: '0.9rem 1rem' }}><div className="metric-label">Ready to bill</div><div style={figure}>{readyCount}</div></div>
        <BookedChart projects={projects} budget={budget} big />
        {footnote}
      </div>
    )
  }

  return (
    <div className="summary-cards">
      <style>{`
        .summary-cards { display: grid; grid-template-columns: minmax(0,3fr) minmax(0,3fr) minmax(0,2.5fr) minmax(0,1.2fr); gap: 8px; margin: 1rem 0; }
        @media (max-width: 960px) { .summary-cards { grid-template-columns: 1fr; } }
      `}</style>
      <Comparison label="Booked" rows={bookedRows} />
      <BookedChart projects={projects} budget={budget} />
      <Comparison label="Projects" count rows={projectRows} />
      <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
        <div className="metric" style={{ flex: 1, padding: '6px 12px' }}><div className="metric-label">Outstanding</div><div className="metric-value amber">{fmt(outstanding)}</div></div>
        <div className="metric" style={{ flex: 1, padding: '6px 12px' }}><div className="metric-label">Ready to bill</div><div className="metric-value amber">{readyCount}</div></div>
      </div>
      {footnote}
    </div>
  )
}
