'use client'

import { useState, useEffect, useMemo } from 'react'
import { Project, totalGrossReceived, fmt, ALLOC_COLORS } from '../lib/data'
import { Payout, DevEarning, fetchPayouts, fetchDevEarnings, upsertPayout, upsertDevEarning } from '../lib/payouts'

const MONTH_ORDER = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec']

function parseYearAndMon(m: string): { mon: number; fullYr: number } {
  const cleaned = m.replace(/,/g, '').trim()
  const dash = cleaned.match(/^([A-Za-z]+)-(\d{2,4})$/)
  if (dash) {
    const yr = parseInt(dash[2])
    return { mon: MONTH_ORDER.indexOf(dash[1]), fullYr: yr < 100 ? (yr > 50 ? 1900 + yr : 2000 + yr) : yr }
  }
  const space = cleaned.match(/^([A-Za-z]+)\s+(\d{2,4})$/)
  if (space) {
    const yr = parseInt(space[2])
    return { mon: MONTH_ORDER.indexOf(space[1]), fullYr: yr < 100 ? (yr > 50 ? 1900 + yr : 2000 + yr) : yr }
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

const JUL_2026 = 2026 * 100 + 6
const Q1_2027_END = 2027 * 100 + 2  // always show through Mar 2027

// Members paid a fixed monthly amount rather than purely a % of revenue. Their ledger starts at `fromNum`
// (earlier months were hourly, so they aren't tracked) and shows whether the allocated share each month
// covers that amount, so any shortfall can be topped up on projects.
// `soldBy` limits the allocation to projects sold by that person (his share comes only from their sales).
const FLAT_PAY: Partial<Record<string, { monthly: number; fromNum: number; label: string; soldBy: string; soldByName: string }>> = {
  A: { monthly: 2500, fromNum: 2027 * 100 + 0, label: 'from Jan 2027', soldBy: 'M', soldByName: 'Monica' },
}

type MemberKey = 'J' | 'M' | 'G' | 'A'
const MEMBERS: { key: MemberKey; name: string }[] = [
  { key: 'J', name: 'John' },
  { key: 'M', name: 'Monica' },
  { key: 'G', name: 'Gaby' },
  { key: 'A', name: 'Altion' },
]

type EditState = { member: MemberKey; month: string; field: 'payout' | 'dev' } | null

export function AllocationsView({ projects }: { projects: Project[] }) {
  const [payouts, setPayouts] = useState<Payout[]>([])
  const [devEarnings, setDevEarnings] = useState<DevEarning[]>([])
  const [collapsed, setCollapsed] = useState<Set<MemberKey>>(new Set())
  const [editState, setEditState] = useState<EditState>(null)
  const [editValue, setEditValue] = useState('')

  useEffect(() => {
    fetchPayouts().then(setPayouts).catch(console.error)
    fetchDevEarnings().then(setDevEarnings).catch(console.error)
  }, [])

  // All months from Jul 2026 through current month, always at least 6 months visible
  const allMonths = useMemo((): string[] => {
    const now = new Date()
    const curNum = now.getFullYear() * 100 + now.getMonth()
    // Show at least through Mar 2027 (Q1) so the table is never empty
    const maxNum = Math.max(curNum, Q1_2027_END)
    const result: string[] = []
    let yr = 2026, mon = 6  // Jul 2026
    while (yr * 100 + mon <= maxNum) {
      result.push(MONTH_ORDER[mon] + ' ' + yr)
      mon++
      if (mon >= 12) { mon = 0; yr++ }
    }
    return result
  }, [])

  // Build running ledger rows for all members, starting from opening balance
  const memberData = useMemo(() => MEMBERS.map(({ key, name }) => {
    // Flat-pay members start at their own month and run through the latest month that has projects.
    let months = allMonths
    const flat = FLAT_PAY[key]
    if (flat) {
      const latest = projects.reduce((m, p) => { const { fullYr } = parseYearAndMon(p.month); return fullYr > 0 ? Math.max(m, monthToNum(p.month)) : m }, 0)
      const now = new Date()
      const maxNum = Math.max(flat.fromNum, Q1_2027_END, latest, now.getFullYear() * 100 + now.getMonth())
      months = []
      for (let n = flat.fromNum; n <= maxNum; n = (n % 100 === 11) ? n + 89 : n + 1) {
        months.push(MONTH_ORDER[n % 100] + ' ' + Math.floor(n / 100))
      }
    }
    const openingBalance = payouts.find(p => p.member === key && p.month === 'Opening')?.amount || 0
    let running = openingBalance
    const rows = months.map(month => {
      const ps = projects.filter(p => normalizeMonth(p.month) === month && (!flat || p.soldBy?.toUpperCase() === flat.soldBy))
      const sales = ps.filter(p => p.soldBy?.toUpperCase() === key).reduce((s, p) => s + p.amount, 0)
      const revShare = ps.reduce((s, p) => s + p.amount * (p.alloc[key] || 0) / 100, 0)
      const cashEarned = ps.reduce((s, p) => s + totalGrossReceived(p) * (p.alloc[key] || 0) / 100, 0)
      const devEarning = devEarnings.find(d => d.member === key && d.month === month)?.amount || 0
      const payout = payouts.find(p => p.member === key && p.month === month)?.amount || 0
      const payAvailable = running + cashEarned + devEarning
      const balance = payAvailable - payout
      const revSharePct = sales > 0 ? revShare / sales * 100 : 0
      const pctCollected = revShare > 0 ? cashEarned / revShare * 100 : 0
      running = balance
      const monthBooked = ps.reduce((s, p) => s + p.amount, 0)
      return { month, monthBooked, sales, revShare, revSharePct, cashEarned, devEarning, payout, payAvailable, balance, pctCollected }
    })
    const totalSales = rows.reduce((s, r) => s + r.sales, 0)
    const totalRevShare = rows.reduce((s, r) => s + r.revShare, 0)
    const totalCashEarned = rows.reduce((s, r) => s + r.cashEarned, 0)
    const totalPaidOut = rows.reduce((s, r) => s + r.payout, 0)
    const currentBalance = rows.length > 0 ? rows[rows.length - 1].balance : openingBalance
    const sales2026 = projects.filter(p => p.soldBy?.toUpperCase() === key && parseYearAndMon(p.month).fullYr === 2026).reduce((s, p) => s + p.amount, 0)
    const sales2025 = projects.filter(p => p.soldBy?.toUpperCase() === key && parseYearAndMon(p.month).fullYr === 2025).reduce((s, p) => s + p.amount, 0)
    return { key, name, rows, openingBalance, totalSales, totalRevShare, totalCashEarned, totalPaidOut, currentBalance, sales2026, sales2025 }
  }), [projects, payouts, devEarnings, allMonths])

  async function commitEdit(member: MemberKey, month: string, field: 'payout' | 'dev') {
    const amount = parseFloat(editValue.replace(/[$,]/g, '')) || 0
    setEditState(null)
    try {
      if (field === 'payout') {
        const note = month === 'Opening' ? 'opening_balance' : ''
        const existing = payouts.find(p => p.member === member && p.month === month)
        const updated = await upsertPayout({ id: existing?.id, member, month, amount, note })
        setPayouts(prev => existing ? prev.map(p => p.id === existing.id ? updated : p) : [...prev, updated])
      } else {
        const existing = devEarnings.find(d => d.member === member && d.month === month)
        const updated = await upsertDevEarning({ id: existing?.id, member, month, amount, note: '' })
        setDevEarnings(prev => existing ? prev.map(d => d.id === existing.id ? updated : d) : [...prev, updated])
      }
    } catch (err) {
      console.error('Failed to save', JSON.stringify(err))
    }
  }

  function startEdit(member: MemberKey, month: string, field: 'payout' | 'dev', current: number) {
    setEditState({ member, month, field })
    setEditValue(current > 0 ? String(current) : '')
  }

  function toggleCollapse(key: MemberKey) {
    setCollapsed(prev => {
      const next = new Set(prev)
      if (next.has(key)) { next.delete(key) } else { next.add(key) }
      return next
    })
  }

  return (
    <div style={{ padding: '1.5rem 0', display: 'flex', flexDirection: 'column', gap: '1.5rem' }}>

      {/* Summary cards */}
      <div style={{ display: 'grid', gridTemplateColumns: `repeat(${MEMBERS.length}, 1fr)`, gap: 8 }}>
        {memberData.map(({ key, name, sales2026, sales2025 }) => (
          <div key={key} style={{ background: 'var(--surface2)', borderRadius: 'var(--radius)', padding: '0.75rem 1rem', border: '0.5px solid var(--border)' }}>
            <div style={{ fontSize: 10, color: ALLOC_COLORS[key], textTransform: 'uppercase', letterSpacing: '0.06em', fontWeight: 600, marginBottom: 4 }}>{name}</div>
            <div style={{ fontSize: 17, fontWeight: 600, marginBottom: 1 }}>{fmt(sales2026)}</div>
            <div style={{ fontSize: 10, color: 'var(--text3)', marginBottom: 4 }}>2026 Sales</div>
            <div style={{ fontSize: 13, fontWeight: 500 }}>{fmt(sales2025)}</div>
            <div style={{ fontSize: 10, color: 'var(--text3)' }}>2025 Sales</div>
          </div>
        ))}
      </div>

      {/* Per-member ledger */}
      {memberData.map(({ key, name, rows, openingBalance, totalSales, totalRevShare, totalCashEarned, totalPaidOut, currentBalance }) => {
        const isCollapsed = collapsed.has(key)
        const totalDevEarning = rows.reduce((s, r) => s + r.devEarning, 0)
        const flatCfg = FLAT_PAY[key]
        const flatRows = flatCfg ? rows.filter(r => monthToNum(r.month) >= flatCfg.fromNum) : []
        const flatNeed = flatCfg ? flatCfg.monthly * flatRows.length : 0
        const flatAlloc = flatRows.reduce((t, r) => t + r.revShare, 0)
        const isEditOpening = editState?.member === key && editState?.month === 'Opening' && editState?.field === 'payout'
        return (
          <div key={key} style={{ border: '0.5px solid var(--border)', borderRadius: 'var(--radius-lg)', overflow: 'hidden' }}>

            {/* Collapsible header */}
            <div onClick={() => toggleCollapse(key)} style={{
              display: 'flex', alignItems: 'center', justifyContent: 'space-between',
              padding: '10px 14px', cursor: 'pointer', userSelect: 'none',
              background: 'var(--surface2)',
              borderBottom: isCollapsed ? 'none' : '0.5px solid var(--border)',
            }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                <span style={{ fontSize: 12, fontWeight: 700, color: ALLOC_COLORS[key], textTransform: 'uppercase', letterSpacing: '0.06em' }}>{name}</span>
                {flatCfg ? (
                  <span style={{ fontSize: 11, color: 'var(--text2)' }}>
                    {fmt(flatNeed)} needed &nbsp;·&nbsp; {fmt(flatAlloc)} allocated &nbsp;·&nbsp;{' '}
                    <span style={{ color: flatAlloc < flatNeed ? 'var(--amber)' : 'var(--green)', fontWeight: 500 }}>
                      {flatAlloc < flatNeed ? `${fmt(flatNeed - flatAlloc)} still to allocate` : 'covered'}
                    </span>
                  </span>
                ) : (
                <span style={{ fontSize: 11, color: 'var(--text2)' }}>
                  {fmt(totalSales)} Sales &nbsp;·&nbsp; {fmt(totalRevShare)} Rev Share &nbsp;·&nbsp; {fmt(totalCashEarned)} Cash Earned &nbsp;·&nbsp; {fmt(totalPaidOut)} Paid Out
                  &nbsp;·&nbsp; <span style={{ color: currentBalance > 0 ? 'var(--amber)' : 'var(--text3)', fontWeight: 500 }}>{fmt(currentBalance)} balance</span>
                </span>
                )}
              </div>
              <span style={{ fontSize: 10, color: 'var(--text3)' }}>{isCollapsed ? '▼' : '▲'}</span>
            </div>

            {!isCollapsed && (
              <>
                {/* Flat-pay coverage: does the allocated share cover the fixed monthly amount? */}
                {FLAT_PAY[key] && (() => {
                  const cfg = FLAT_PAY[key]!
                  const cov = rows.filter(r => monthToNum(r.month) >= cfg.fromNum)
                  if (cov.length === 0) return null
                  const target = cfg.monthly * cov.length
                  const alloc = cov.reduce((s, r) => s + r.revShare, 0)
                  const th: React.CSSProperties = { textAlign: 'right', padding: '4px 10px', fontSize: 10, fontWeight: 600, color: 'var(--text3)', textTransform: 'uppercase', letterSpacing: '0.04em' }
                  const td: React.CSSProperties = { textAlign: 'right', padding: '4px 10px', fontSize: 12 }
                  return (
                    <div style={{ padding: '10px 14px', borderBottom: '0.5px solid var(--border)', background: 'var(--surface)' }}>
                      <div style={{ fontSize: 11, color: 'var(--text2)', marginBottom: 6 }}>
                        <b>Coverage of {fmt(cfg.monthly)}/mo flat pay</b> ({cfg.label}) — allocated share of {cfg.soldByName}'s sales vs. what he needs
                      </div>
                      <table style={{ borderCollapse: 'collapse', width: '100%', maxWidth: 760 }}>
                        <thead>
                          <tr>
                            <th style={{ ...th, textAlign: 'left' }}>Month</th>
                            <th style={th}>Needs</th><th style={th}>Allocated</th><th style={th}>Still to allocate</th>
                            <th style={th}>Covered</th><th style={th}>{cfg.soldByName}'s sales</th><th style={th}>% of sales to cover</th>
                          </tr>
                        </thead>
                        <tbody>
                          {cov.map(r => {
                            const gap = Math.max(0, cfg.monthly - r.revShare)
                            const covered = r.revShare / cfg.monthly * 100
                            return (
                              <tr key={r.month}>
                                <td style={{ ...td, textAlign: 'left' }}>{r.month}</td>
                                <td style={td}>{fmt(cfg.monthly)}</td>
                                <td style={td}>{fmt(r.revShare)}</td>
                                <td style={{ ...td, fontWeight: 600, color: gap > 0 ? 'var(--amber)' : 'var(--green)' }}>{gap > 0 ? fmt(gap) : '✓ covered'}</td>
                                <td style={{ ...td, color: 'var(--text2)' }}>{Math.round(Math.min(covered, 999))}%</td>
                                <td style={{ ...td, color: 'var(--text2)' }}>{fmt(r.monthBooked)}</td>
                                <td style={{ ...td, color: 'var(--text2)' }}>{r.monthBooked > 0 ? (cfg.monthly / r.monthBooked * 100).toFixed(1) + '%' : '—'}</td>
                              </tr>
                            )
                          })}
                          <tr>
                            <td style={{ ...td, textAlign: 'left', fontWeight: 700, borderTop: '0.5px solid var(--border)' }}>Total</td>
                            <td style={{ ...td, fontWeight: 700, borderTop: '0.5px solid var(--border)' }}>{fmt(target)}</td>
                            <td style={{ ...td, fontWeight: 700, borderTop: '0.5px solid var(--border)' }}>{fmt(alloc)}</td>
                            <td style={{ ...td, fontWeight: 700, borderTop: '0.5px solid var(--border)', color: alloc < target ? 'var(--amber)' : 'var(--green)' }}>{alloc < target ? fmt(target - alloc) : '✓ covered'}</td>
                            <td style={{ ...td, color: 'var(--text2)', borderTop: '0.5px solid var(--border)' }}>{Math.round(alloc / target * 100)}%</td>
                            <td style={{ borderTop: '0.5px solid var(--border)' }}></td><td style={{ borderTop: '0.5px solid var(--border)' }}></td>
                          </tr>
                        </tbody>
                      </table>
                    </div>
                  )
                })()}

                {!FLAT_PAY[key] && (<>
                {/* Opening Balance row */}
                <div style={{
                  display: 'flex', alignItems: 'center', gap: 12,
                  padding: '8px 14px', borderBottom: '0.5px solid var(--border)',
                  background: 'var(--surface)',
                }}>
                  <span style={{ fontSize: 11, color: 'var(--text2)' }}>Opening Balance (as of Jun 30 2026):</span>
                  {isEditOpening ? (
                    <input
                      autoFocus
                      type="number"
                      value={editValue}
                      onChange={e => setEditValue(e.target.value)}
                      onBlur={() => commitEdit(key, 'Opening', 'payout')}
                      onKeyDown={e => {
                        if (e.key === 'Enter') commitEdit(key, 'Opening', 'payout')
                        if (e.key === 'Escape') setEditState(null)
                      }}
                      className="pe-input"
                      style={{ width: 100, textAlign: 'right', fontSize: 12 }}
                    />
                  ) : (
                    <span
                      onClick={e => { e.stopPropagation(); startEdit(key, 'Opening', 'payout', openingBalance) }}
                      title="Click to edit"
                      style={{
                        cursor: 'pointer',
                        fontVariantNumeric: 'tabular-nums',
                        borderBottom: '1px dashed var(--border2)',
                        fontWeight: 500,
                        color: openingBalance !== 0 ? 'var(--text)' : 'var(--text3)',
                      }}
                    >
                      {openingBalance !== 0 ? fmt(openingBalance) : '+ set opening balance'}
                    </span>
                  )}
                </div>

                <div style={{ overflowX: 'auto' }}>
                  <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 11 }}>
                    <thead>
                      <tr>
                        <th style={{ padding: '4px 6px' }}>Month</th>
                        <th style={{ textAlign: 'right', padding: '4px 6px' }}>Sales</th>
                        <th style={{ textAlign: 'right', padding: '4px 6px' }}>Rev Share</th>
                        <th style={{ textAlign: 'right', padding: '4px 6px' }}>Rev Share %</th>
                        <th style={{ textAlign: 'right', padding: '4px 6px' }}>$ Collected</th>
                        <th style={{ textAlign: 'right', padding: '4px 6px' }}>% Collected</th>
                        <th style={{ textAlign: 'right', padding: '4px 6px' }}>Dev Earnings</th>
                        <th style={{ textAlign: 'right', padding: '4px 6px' }}>Pay Available</th>
                        <th style={{ textAlign: 'right', padding: '4px 6px' }}>Cash Paid Out</th>
                        <th style={{ textAlign: 'right', padding: '4px 6px' }}>Balance</th>
                      </tr>
                    </thead>
                    <tbody>
                      {rows.map(r => {
                        const isEditDev = editState?.member === key && editState?.month === r.month && editState?.field === 'dev'
                        const isEditPayout = editState?.member === key && editState?.month === r.month && editState?.field === 'payout'
                        return (
                          <tr key={r.month}>
                            <td style={{ fontWeight: 500, padding: '3px 6px' }}>{r.month}</td>

                            {/* Sales */}
                            <td style={{ textAlign: 'right', padding: '3px 6px', fontVariantNumeric: 'tabular-nums', color: r.sales > 0 ? 'var(--text)' : 'var(--text3)' }}>
                              {r.sales > 0 ? fmt(r.sales) : '—'}
                            </td>

                            {/* Rev Share — booked */}
                            <td style={{ textAlign: 'right', padding: '3px 6px', fontVariantNumeric: 'tabular-nums', color: r.revShare > 0 ? 'var(--text2)' : 'var(--text3)' }}>
                              {r.revShare > 0 ? fmt(r.revShare) : '—'}
                            </td>

                            {/* Rev Share % */}
                            <td style={{ textAlign: 'right', padding: '3px 6px', fontVariantNumeric: 'tabular-nums', color: 'var(--text2)' }}>
                              {r.revSharePct > 0 ? r.revSharePct.toFixed(0) + '%' : '—'}
                            </td>

                            {/* $ Collected — cash earned */}
                            <td style={{ textAlign: 'right', padding: '3px 6px', fontVariantNumeric: 'tabular-nums', color: r.cashEarned > 0 ? ALLOC_COLORS[key] : 'var(--text3)' }}>
                              {r.cashEarned > 0 ? fmt(r.cashEarned) : '—'}
                            </td>

                            {/* % Collected */}
                            <td style={{ textAlign: 'right', padding: '3px 6px', fontVariantNumeric: 'tabular-nums', color: 'var(--text2)' }}>
                              {r.pctCollected > 0 ? r.pctCollected.toFixed(0) + '%' : '—'}
                            </td>

                            {/* Dev Earnings — editable */}
                            <td style={{ textAlign: 'right', padding: '3px 6px' }}>
                              {isEditDev ? (
                                <input autoFocus type="number" value={editValue}
                                  onChange={e => setEditValue(e.target.value)}
                                  onBlur={() => commitEdit(key, r.month, 'dev')}
                                  onKeyDown={e => { if (e.key === 'Enter') commitEdit(key, r.month, 'dev'); if (e.key === 'Escape') setEditState(null) }}
                                  className="pe-input"
                                  style={{ width: 70, textAlign: 'right', fontSize: 11 }} />
                              ) : (
                                <span onClick={() => startEdit(key, r.month, 'dev', r.devEarning)}
                                  title="Click to edit"
                                  style={{ cursor: 'pointer', fontVariantNumeric: 'tabular-nums', borderBottom: '1px dashed var(--border2)', color: r.devEarning > 0 ? 'var(--text)' : 'var(--text3)' }}>
                                  {r.devEarning > 0 ? fmt(r.devEarning) : '+ add'}
                                </span>
                              )}
                            </td>

                            {/* Pay Available */}
                            <td style={{ textAlign: 'right', padding: '3px 6px', fontVariantNumeric: 'tabular-nums', color: r.payAvailable > 0 ? 'var(--text)' : 'var(--text3)' }}>
                              {r.payAvailable > 0 ? fmt(r.payAvailable) : '—'}
                            </td>

                            {/* Cash Paid Out — editable */}
                            <td style={{ textAlign: 'right', padding: '3px 6px' }}>
                              {isEditPayout ? (
                                <input autoFocus type="number" value={editValue}
                                  onChange={e => setEditValue(e.target.value)}
                                  onBlur={() => commitEdit(key, r.month, 'payout')}
                                  onKeyDown={e => { if (e.key === 'Enter') commitEdit(key, r.month, 'payout'); if (e.key === 'Escape') setEditState(null) }}
                                  className="pe-input"
                                  style={{ width: 70, textAlign: 'right', fontSize: 11 }} />
                              ) : (
                                <span onClick={() => startEdit(key, r.month, 'payout', r.payout)}
                                  title="Click to edit"
                                  style={{ cursor: 'pointer', fontVariantNumeric: 'tabular-nums', borderBottom: '1px dashed var(--border2)', color: r.payout > 0 ? 'var(--red)' : 'var(--text3)' }}>
                                  {r.payout > 0 ? fmt(r.payout) : '+ add'}
                                </span>
                              )}
                            </td>

                            {/* Balance */}
                            <td style={{ textAlign: 'right', padding: '3px 6px', fontVariantNumeric: 'tabular-nums', fontWeight: 500, color: r.balance > 0 ? 'var(--amber)' : r.balance < 0 ? 'var(--red)' : 'var(--text3)' }}>
                              {r.balance !== 0 ? fmt(Math.abs(r.balance)) : '—'}
                            </td>
                          </tr>
                        )
                      })}

                      {/* Total row */}
                      {rows.length > 0 && (
                        <tr style={{ borderTop: '1px solid var(--border2)', fontWeight: 600 }}>
                          <td style={{ padding: '3px 6px' }}>Total</td>
                          <td style={{ textAlign: 'right', padding: '3px 6px', fontVariantNumeric: 'tabular-nums' }}>{totalSales > 0 ? fmt(totalSales) : '—'}</td>
                          <td style={{ textAlign: 'right', padding: '3px 6px', fontVariantNumeric: 'tabular-nums', color: 'var(--text2)' }}>{fmt(totalRevShare)}</td>
                          <td style={{ padding: '3px 6px' }}></td>
                          <td style={{ textAlign: 'right', padding: '3px 6px', fontVariantNumeric: 'tabular-nums', color: ALLOC_COLORS[key] }}>{fmt(totalCashEarned)}</td>
                          <td style={{ padding: '3px 6px' }}></td>
                          <td style={{ textAlign: 'right', padding: '3px 6px', fontVariantNumeric: 'tabular-nums' }}>{totalDevEarning > 0 ? fmt(totalDevEarning) : '—'}</td>
                          <td style={{ padding: '3px 6px' }}></td>
                          <td style={{ textAlign: 'right', padding: '3px 6px', fontVariantNumeric: 'tabular-nums' }}>{totalPaidOut > 0 ? fmt(totalPaidOut) : '—'}</td>
                          <td style={{ textAlign: 'right', padding: '3px 6px', fontVariantNumeric: 'tabular-nums', color: currentBalance > 0 ? 'var(--amber)' : 'var(--text3)' }}>{fmt(currentBalance)}</td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                </div>
                </>)}
              </>
            )}
          </div>
        )
      })}
    </div>
  )
}
