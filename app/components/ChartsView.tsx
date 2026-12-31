'use client'

import { useState } from 'react'
import {
  BarChart, Bar, LabelList, XAxis, YAxis, CartesianGrid, Tooltip, Legend, ResponsiveContainer,
} from 'recharts'
import { Project, totalNetReceived, fmt } from '../lib/data'

type MemberKey = 'J' | 'M'
const MEMBERS: MemberKey[] = ['J', 'M']

const MONTH_ORDER = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec']

function parseYearAndMon(m: string): { mon: number; fullYr: number } {
  const cleaned = m.replace(/,/g, '').trim()
  const dashMatch = cleaned.match(/^([A-Za-z]+)-(\d{2,4})$/)
  if (dashMatch) {
    const mon = MONTH_ORDER.indexOf(dashMatch[1])
    const yr = parseInt(dashMatch[2])
    return { mon, fullYr: yr < 100 ? (yr > 50 ? 1900 + yr : 2000 + yr) : yr }
  }
  const spaceMatch = cleaned.match(/^([A-Za-z]+)\s+(\d{2,4})$/)
  if (spaceMatch) {
    const mon = MONTH_ORDER.indexOf(spaceMatch[1])
    const yr = parseInt(spaceMatch[2])
    return { mon, fullYr: yr < 100 ? (yr > 50 ? 1900 + yr : 2000 + yr) : yr }
  }
  return { mon: -1, fullYr: 0 }
}

function monthToNum(m: string): number {
  const { mon, fullYr } = parseYearAndMon(m)
  return fullYr * 100 + mon
}

function normalizeMonth(m: string): string {
  const { mon, fullYr } = parseYearAndMon(m)
  if (mon < 0 || fullYr === 0) return m.replace(/,/g, '').trim()
  return MONTH_ORDER[mon] + ' ' + fullYr
}

function extractYear(m: string): string {
  const { fullYr } = parseYearAndMon(m)
  return fullYr > 0 ? String(fullYr) : ''
}

const DELIVERY_COLORS: Record<string, string> = {
  'FM':                   '#1D9E75',
  'FM Update':            '#378ADD',
  'Decks / BP':           '#8E6BE8',
  'Advisory':             '#F2994A',
  'Fractional CFO':       '#E5C13A',
  'Custom Tool': '#9BD13F',
  'Other':                '#888780',
}
const FALLBACK_COLORS = ['#5BD1E8', '#E5484D', '#B8B5AA']

const tickFmt = (v: number) => v >= 1000 ? '$' + (v / 1000).toFixed(0) + 'k' : '$' + v

const sectionLabel: React.CSSProperties = {
  fontSize: 10, fontWeight: 600, color: 'var(--text2)',
  textTransform: 'uppercase', letterSpacing: '0.07em', marginBottom: '1rem',
}

const tooltipStyle: React.CSSProperties = {
  fontSize: 12, borderRadius: 8,
  border: '0.5px solid var(--border)', background: 'var(--surface)',
}

const darkTooltip: React.CSSProperties = {
  backgroundColor: '#1a2744', border: '1px solid #2a3a5c', borderRadius: 6, color: '#f0f0ec', fontSize: 12,
}

const TOTALS_ONLY_KEY = 'nb_kpi_totals_only'

export function ChartsView({ projects }: { projects: Project[] }) {
  const [totalsOnly, setTotalsOnly] = useState(() => localStorage.getItem(TOTALS_ONLY_KEY) === 'true')
  const [compareBy, setCompareBy] = useState<'count' | 'amount'>('count')
  function toggleMonths() {
    localStorage.setItem(TOTALS_ONLY_KEY, String(!totalsOnly))
    setTotalsOnly(!totalsOnly)
  }

  // Monthly booked vs collected — all months with data, sorted chronologically
  const monthMap: Record<string, { Booked: number; Collected: number; byMember: Record<MemberKey, number> }> = {}
  projects.forEach(p => {
    const m = normalizeMonth(p.month)
    if (!m) return
    if (!monthMap[m]) monthMap[m] = { Booked: 0, Collected: 0, byMember: { J: 0, M: 0 } }
    monthMap[m].Booked += p.amount
    monthMap[m].Collected += totalNetReceived(p)
    const soldBy = p.soldBy?.toUpperCase()
    MEMBERS.forEach(k => { if (soldBy === k) monthMap[m].byMember[k] += p.amount })
  })
  const monthlyData = Object.entries(monthMap)
    .map(([month, vals]) => ({ month, ...vals }))
    .sort((a, b) => monthToNum(a.month) - monthToNum(b.month))

  const months2025 = monthlyData.filter(r => monthToNum(r.month) < 2026 * 100)
  const sinceJan2026 = monthlyData.filter(r => monthToNum(r.month) >= 2026 * 100)
  // The table and its totals stop at Dec 2026; 2027 is tracked on the Budget tab.
  const months2026 = sinceJan2026.filter(r => monthToNum(r.month) < 2027 * 100)

  const sumRows = (rows: typeof monthlyData) => rows.reduce((acc, r) => {
    acc.Booked += r.Booked
    acc.Collected += r.Collected
    MEMBERS.forEach(k => { acc.byMember[k] += r.byMember[k] })
    return acc
  }, { Booked: 0, Collected: 0, byMember: { J: 0, M: 0 } as Record<MemberKey, number> })

  const sum2025 = sumRows(months2025)
  const sum2026 = sumRows(months2026)
  const pctOf = (byMember: Record<MemberKey, number>, booked: number, k: MemberKey) =>
    booked > 0 ? byMember[k] / booked * 100 : null

  // Chart: 2025 months collapse into a single "2025 Avg" bar (no Collected bar), 2026 stays monthly, chronological
  const monthlyChartData = [
    ...(months2025.length > 0 ? [{ month: '2025 Avg', Booked: sum2025.Booked / 12, Collected: null as number | null }] : []),
    ...sinceJan2026.map(r => ({ month: r.month, Booked: r.Booked, Collected: r.Collected as number | null })),
  ]

  // Table: 2026 months descending (most recent first), then a single "2025 Avg" row, then totals
  const tableRows = [
    ...[...months2026].sort((a, b) => monthToNum(b.month) - monthToNum(a.month)).map(r => ({
      month: r.month,
      Booked: r.Booked,
      Collected: r.Collected as number | null,
      jAmt: r.byMember.J,
      mAmt: r.byMember.M,
      jPct: pctOf(r.byMember, r.Booked, 'J'),
      mPct: pctOf(r.byMember, r.Booked, 'M'),
    })),
    ...(months2025.length > 0 ? [{
      month: '2025 Avg',
      Booked: sum2025.Booked / 12,
      Collected: null as number | null,
      jAmt: sum2025.byMember.J / 12,
      mAmt: sum2025.byMember.M / 12,
      jPct: pctOf(sum2025.byMember, sum2025.Booked, 'J'),
      mPct: pctOf(sum2025.byMember, sum2025.Booked, 'M'),
    }] : []),
    // 2026 isn't a complete year yet, so average over the months of 2026 data seen so far
    // (not a fixed /12) — that's what makes this comparable to the 2025 full-year average.
    ...(months2026.length > 0 ? [{
      month: '2026 Avg',
      Booked: sum2026.Booked / months2026.length,
      Collected: sum2026.Collected / months2026.length as number | null,
      jAmt: sum2026.byMember.J / months2026.length,
      mAmt: sum2026.byMember.M / months2026.length,
      jPct: pctOf(sum2026.byMember, sum2026.Booked, 'J'),
      mPct: pctOf(sum2026.byMember, sum2026.Booked, 'M'),
    }] : []),
  ]

  const total2026 = {
    label: '2026 Total',
    Booked: sum2026.Booked,
    Collected: sum2026.Collected as number | null,
    jAmt: sum2026.byMember.J,
    mAmt: sum2026.byMember.M,
    jPct: pctOf(sum2026.byMember, sum2026.Booked, 'J'),
    mPct: pctOf(sum2026.byMember, sum2026.Booked, 'M'),
  }
  const fullBooked = sum2025.Booked + sum2026.Booked
  const fullByMember: Record<MemberKey, number> = { J: sum2025.byMember.J + sum2026.byMember.J, M: sum2025.byMember.M + sum2026.byMember.M }
  const totalAll = {
    label: '2025-2026 Total',
    Booked: fullBooked,
    Collected: sum2026.Collected as number | null, // 2025 has no Collected data yet
    jAmt: fullByMember.J,
    mAmt: fullByMember.M,
    jPct: pctOf(fullByMember, fullBooked, 'J'),
    mPct: pctOf(fullByMember, fullBooked, 'M'),
  }

  // Annual — booked and collected per year
  const annualMap: Record<string, { Booked: number; Collected: number }> = {}
  projects.forEach(p => {
    const yr = extractYear(p.month)
    if (!yr) return
    if (!annualMap[yr]) annualMap[yr] = { Booked: 0, Collected: 0 }
    annualMap[yr].Booked += p.amount
    annualMap[yr].Collected += totalNetReceived(p)
  })
  const annualData = ['2025', '2026'].map(yr => ({
    year: yr, ...(annualMap[yr] || { Booked: 0, Collected: 0 }),
  }))

  // 2026 bookings by delivery type — stacked bar per month
  const KNOWN_DELIVERIES = ['FM', 'FM Update', 'Advisory', 'Fractional CFO', 'Custom Tool']
  // Pitch decks and business plans are reported together.
  const DECKS = 'Decks / BP'
  // Delivery type allows picking more than one (e.g. "Advisory, PD"), stored as a comma-separated
  // string — split it out so each selected type is recognized on its own instead of the whole
  // string falling through to "Other" because it doesn't exactly match a single known value.
  function normalizeDelivery(raw: string | undefined): string[] {
    const parts = (raw ?? '').split(',').map(s => s.trim()).filter(Boolean)
    const types = parts.map(d => ['PD', 'Pitch Deck', 'Deck', 'BP', 'Business Plan'].includes(d) ? DECKS : KNOWN_DELIVERIES.includes(d) ? d : 'Other')
    // A project with both a deck and a business plan is one Decks / BP item, not two.
    return [...new Set(types)]
  }

  const projects2026 = projects.filter(p => extractYear(p.month) === '2026')
  const deliveries = [...new Set(projects2026.flatMap(p => normalizeDelivery(p.delivery)))].sort()
  const MONTHS = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec']
  const deliveryData = MONTHS.map(m => {
    const month = m + ' 2026'
    const row: Record<string, string | number> = { month: m }
    deliveries.forEach(d => { row[d] = 0 })
    // A project's Booked Amount covers all of its selected delivery types together, not each one
    // in full — split it evenly across them so the stacked bar still totals to the real monthly
    // Booked figure instead of over-counting a multi-type project once per type.
    projects.filter(p => normalizeMonth(p.month) === month).forEach(p => {
      const types = normalizeDelivery(p.delivery)
      if (types.length === 0) return
      const share = p.amount / types.length
      types.forEach(d => { row[d] = (row[d] as number) + share })
    })
    return row
  })

  // Delivery types side by side, 2025 vs 2026. A multi-type project counts once under each type;
  // its booked amount is split between them.
  const byType = new Map<string, { type: string; '2025': number; '2026': number }>()
  projects.forEach(p => {
    const year = extractYear(p.month)
    if (year !== '2025' && year !== '2026') return
    const types = normalizeDelivery(p.delivery)
    types.forEach(type => {
      const row = byType.get(type) || { type, '2025': 0, '2026': 0 }
      row[year] += compareBy === 'count' ? 1 : p.amount / types.length
      byType.set(type, row)
    })
  })
  // Biggest in 2026 first, with the catch-all last.
  const comparison = [...byType.values()].sort((a, b) =>
    Number(a.type === 'Other') - Number(b.type === 'Other') || b['2026'] - a['2026'] || b['2025'] - a['2025'])
  const compareFmt = (v: unknown) => compareBy === 'count' ? String(v) : fmt(Number(v))

  // Top clients by lifetime billing (Booked Amount), across all months/years. Some startup names
  // carry a trailing address/newline (e.g. "Night & Day Drinks Group Ltd\n71-75 Shelton Street...")
  // — group and display by just the first line so those don't fragment into separate rows.
  const clientName = (startup: string) => (startup || '').split('\n')[0].trim()
  const lifetimeByClient = new Map<string, number>()
  projects.forEach(p => {
    const name = clientName(p.startup)
    if (!name) return
    lifetimeByClient.set(name, (lifetimeByClient.get(name) || 0) + p.amount)
  })
  const TOP_CLIENTS_N = 10
  const topClients = [...lifetimeByClient.entries()]
    .map(([client, total]) => ({ client, total }))
    .sort((a, b) => b.total - a.total)
    .slice(0, TOP_CLIENTS_N)

  return (
    <div style={{ padding: '1.5rem 0', display: 'flex', flexDirection: 'column', gap: '2.5rem' }}>

      <div>
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '2rem', alignItems: 'start' }}>
          <div>
            <div style={sectionLabel}>Monthly Booked vs Collected</div>
            <ResponsiveContainer width="100%" height={280}>
              <BarChart data={monthlyChartData} margin={{ top: 4, right: 16, bottom: 52, left: 56 }} barGap={2} barCategoryGap="30%">
                <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="var(--border)" />
                <XAxis dataKey="month" angle={-45} textAnchor="end" tick={{ fontSize: 10, fill: 'var(--text2)' }} interval={0} />
                <YAxis tickFormatter={tickFmt} tick={{ fontSize: 10, fill: 'var(--text2)' }} axisLine={false} tickLine={false} />
                <Tooltip formatter={(v, name) => [fmt(v as number), name]} cursor={{ fill: 'rgba(255,255,255,0.04)' }} contentStyle={darkTooltip} />
                <Legend wrapperStyle={{ fontSize: 11, paddingTop: 48 }} />
                <Bar dataKey="Booked" fill="#534AB7" radius={[3, 3, 0, 0]} background={{ fill: 'transparent' }} />
                <Bar dataKey="Collected" fill="#1D9E75" radius={[3, 3, 0, 0]} background={{ fill: 'transparent' }} />
              </BarChart>
            </ResponsiveContainer>
          </div>

          <div>
            <div style={sectionLabel}>Top Clients by Lifetime Billing</div>
            {topClients.length === 0
              ? <p style={{ fontSize: 12, color: 'var(--text3)' }}>No data yet.</p>
              : (
                <ResponsiveContainer width="100%" height={280}>
                  <BarChart data={topClients} margin={{ top: 4, right: 16, bottom: 52, left: 56 }} barCategoryGap="30%">
                    <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="var(--border)" />
                    <XAxis dataKey="client" angle={-45} textAnchor="end" tick={{ fontSize: 10, fill: 'var(--text2)' }} interval={0} />
                    <YAxis tickFormatter={tickFmt} tick={{ fontSize: 10, fill: 'var(--text2)' }} axisLine={false} tickLine={false} />
                    <Tooltip formatter={(v) => [fmt(v as number), 'Lifetime Billing']} cursor={{ fill: 'rgba(255,255,255,0.04)' }} contentStyle={darkTooltip} />
                    <Bar dataKey="total" fill="#534AB7" radius={[3, 3, 0, 0]} background={{ fill: 'transparent' }} />
                  </BarChart>
                </ResponsiveContainer>
              )}
          </div>
        </div>

        <button className="btn" style={{ marginTop: '1rem' }} onClick={toggleMonths}>
          {totalsOnly ? '▸ Show months' : '▾ Totals only'}
        </button>
        <div className="table-wrap" style={{ marginTop: 8 }}>
          <table style={{ minWidth: 'auto', tableLayout: 'auto' }}>
            <thead>
              <tr>
                <th>Month</th>
                <th>Booked</th>
                <th>Collected</th>
                <th>Pending</th>
                <th>J $</th>
                <th>J %</th>
                <th>M $</th>
                <th>M %</th>
              </tr>
            </thead>
            <tbody>
              {totalsOnly ? null : tableRows.length === 0
                ? <tr><td colSpan={8}>No data</td></tr>
                : tableRows.map(row => {
                  const pending = row.Collected !== null ? row.Booked - row.Collected : null
                  return (
                    <tr key={row.month}>
                      <td>{row.month}</td>
                      <td className="amt">{fmt(row.Booked)}</td>
                      <td className="amt">{row.Collected !== null ? fmt(row.Collected) : '—'}</td>
                      <td className="amt" style={{ color: pending !== null && pending < 0 ? 'var(--red)' : 'var(--text3)' }}>{pending !== null ? fmt(pending) : '—'}</td>
                      <td className="amt">{fmt(row.jAmt)}</td>
                      <td className="amt">{row.jPct !== null ? Math.round(row.jPct) + '%' : '—'}</td>
                      <td className="amt">{fmt(row.mAmt)}</td>
                      <td className="amt">{row.mPct !== null ? Math.round(row.mPct) + '%' : '—'}</td>
                    </tr>
                  )
                })}
            </tbody>
            {tableRows.length > 0 && (
              <tfoot>
                {[total2026, totalAll].map(t => {
                  const pending = t.Collected !== null ? t.Booked - t.Collected : null
                  return (
                    <tr key={t.label}>
                      <td style={{ fontWeight: 600 }}>{t.label}</td>
                      <td className="amt" style={{ fontWeight: 600 }}>{fmt(t.Booked)}</td>
                      <td className="amt" style={{ fontWeight: 600 }}>{t.Collected !== null ? fmt(t.Collected) : '—'}</td>
                      <td className="amt" style={{ fontWeight: 600, color: pending !== null && pending < 0 ? 'var(--red)' : 'var(--text3)' }}>
                        {pending !== null ? fmt(pending) : '—'}
                      </td>
                      <td className="amt" style={{ fontWeight: 600 }}>{fmt(t.jAmt)}</td>
                      <td className="amt" style={{ fontWeight: 600 }}>{t.jPct !== null ? Math.round(t.jPct) + '%' : '—'}</td>
                      <td className="amt" style={{ fontWeight: 600 }}>{fmt(t.mAmt)}</td>
                      <td className="amt" style={{ fontWeight: 600 }}>{t.mPct !== null ? Math.round(t.mPct) + '%' : '—'}</td>
                    </tr>
                  )
                })}
              </tfoot>
            )}
          </table>
        </div>
      </div>

      {/* Annual Booked + Collected side by side */}
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '2rem' }}>
        <div>
          <div style={sectionLabel}>Annual Booked — 2025 vs 2026</div>
          <ResponsiveContainer width="100%" height={240}>
            <BarChart data={annualData} margin={{ top: 4, right: 16, bottom: 8, left: 56 }}>
              <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="var(--border)" />
              <XAxis dataKey="year" tick={{ fontSize: 11, fill: 'var(--text2)' }} axisLine={false} tickLine={false} />
              <YAxis tickFormatter={tickFmt} tick={{ fontSize: 10, fill: 'var(--text2)' }} axisLine={false} tickLine={false} />
              <Tooltip formatter={(v) => [fmt(v as number), 'Booked']} cursor={{ fill: 'rgba(255,255,255,0.04)' }} contentStyle={tooltipStyle} />
              <Bar dataKey="Booked" fill="#534AB7" radius={[3, 3, 0, 0]} background={{ fill: 'transparent' }} />
            </BarChart>
          </ResponsiveContainer>
        </div>
        <div>
          <div style={sectionLabel}>Annual Collected — 2025 vs 2026</div>
          <ResponsiveContainer width="100%" height={240}>
            <BarChart data={annualData} margin={{ top: 4, right: 16, bottom: 8, left: 56 }}>
              <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="var(--border)" />
              <XAxis dataKey="year" tick={{ fontSize: 11, fill: 'var(--text2)' }} axisLine={false} tickLine={false} />
              <YAxis tickFormatter={tickFmt} tick={{ fontSize: 10, fill: 'var(--text2)' }} axisLine={false} tickLine={false} />
              <Tooltip formatter={(v) => [fmt(v as number), 'Collected']} cursor={{ fill: 'rgba(255,255,255,0.04)' }} contentStyle={tooltipStyle} />
              <Bar dataKey="Collected" fill="#1D9E75" radius={[3, 3, 0, 0]} background={{ fill: 'transparent' }} />
            </BarChart>
          </ResponsiveContainer>
        </div>
      </div>

      <div>
        <div style={sectionLabel}>2026 Bookings by Delivery Type</div>
        {deliveries.length === 0
          ? <p style={{ fontSize: 12, color: 'var(--text3)' }}>No 2026 data yet.</p>
          : (
            <ResponsiveContainer width="100%" height={280}>
              <BarChart data={deliveryData} margin={{ top: 4, right: 16, bottom: 8, left: 56 }}>
                <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="var(--border)" />
                <XAxis dataKey="month" tick={{ fontSize: 10, fill: 'var(--text2)' }} axisLine={false} tickLine={false} />
                <YAxis tickFormatter={tickFmt} tick={{ fontSize: 10, fill: 'var(--text2)' }} axisLine={false} tickLine={false} />
                <Tooltip formatter={(v) => fmt(v as number)} cursor={{ fill: 'rgba(255,255,255,0.04)' }} contentStyle={tooltipStyle} />
                <Legend wrapperStyle={{ fontSize: 11 }} />
                {deliveries.map((d, i) => (
                  <Bar
                    key={d}
                    dataKey={d}
                    stackId="a"
                    fill={DELIVERY_COLORS[d] || FALLBACK_COLORS[i % FALLBACK_COLORS.length]}
                    stroke="var(--bg)"
                    strokeWidth={1}
                    radius={i === deliveries.length - 1 ? [3, 3, 0, 0] : undefined}
                    background={{ fill: 'transparent' }}
                  />
                ))}
              </BarChart>
            </ResponsiveContainer>
          )}
      </div>

      <div>
        <div style={{ display: 'flex', alignItems: 'baseline', gap: 12 }}>
          <div style={sectionLabel}>Delivery Types — 2025 vs 2026</div>
          {(['count', 'amount'] as const).map(v => (
            <button key={v} className={`btn ${compareBy === v ? 'btn-primary' : ''}`} style={{ fontSize: 11, padding: '2px 10px' }} onClick={() => setCompareBy(v)}>
              {v === 'count' ? 'Deals' : 'Booked $'}
            </button>
          ))}
        </div>
        <ResponsiveContainer width="100%" height={comparison.length * 46 + 50}>
          <BarChart layout="vertical" data={comparison} margin={{ top: 0, right: 64, bottom: 0, left: 8 }} barGap={2} barCategoryGap="24%">
            <CartesianGrid strokeDasharray="3 3" horizontal={false} stroke="var(--border)" />
            <XAxis type="number" tickFormatter={compareBy === 'count' ? String : tickFmt} tick={{ fontSize: 10, fill: 'var(--text2)' }} axisLine={false} tickLine={false} />
            <YAxis type="category" dataKey="type" width={110} tick={{ fontSize: 11, fill: 'var(--text2)' }} axisLine={false} tickLine={false} />
            <Tooltip formatter={(v) => compareFmt(v)} cursor={{ fill: 'rgba(255,255,255,0.04)' }} contentStyle={darkTooltip} />
            <Legend verticalAlign="top" align="left" wrapperStyle={{ fontSize: 11, paddingBottom: 8 }} formatter={(v) => <span style={{ color: 'var(--text2)' }}>{v}</span>} />
            {([['2025', '#888780'], ['2026', '#3987e5']] as const).map(([year, color]) => (
              <Bar key={year} dataKey={year} fill={color} radius={[0, 4, 4, 0]} isAnimationActive={false}>
                <LabelList dataKey={year} position="right" formatter={compareFmt} style={{ fontSize: 10, fill: 'var(--text2)' }} />
              </Bar>
            ))}
          </BarChart>
        </ResponsiveContainer>
        <p style={{ fontSize: 11, color: 'var(--text3)', marginTop: 6 }}>
          A project with more than one delivery type counts once under each; its dollar amount is split between them.
        </p>
      </div>

    </div>
  )
}
