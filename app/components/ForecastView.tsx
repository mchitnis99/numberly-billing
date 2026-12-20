'use client'

import { useState, useEffect, useMemo, useRef } from 'react'
import { Project, fmt } from '../lib/data'
import {
  FORECAST_YEAR, MONTHS, STREAMS, FORECAST_SETUP_SQL,
  ForecastData, ExpenseLine, StreamKey, StreamPlan, Overrides, RawForecast,
  sum, noOverrides, streamCounts, streamRevenue, expenseAmounts, streamActuals,
  normalizeForecast, defaultStreams, loadForecast, saveForecast,
} from '../lib/forecast'

const COLS = 17 // label, avg, 12 months, year, prior year, actions

const sectionLabel: React.CSSProperties = {
  fontSize: 10, fontWeight: 600, color: 'var(--text2)',
  textTransform: 'uppercase', letterSpacing: '0.07em',
}

const inputStyle: React.CSSProperties = {
  textAlign: 'right', padding: '3px 5px', border: '0.5px solid var(--border2)', borderRadius: 'var(--radius)',
  background: 'var(--surface)', color: 'var(--text)', fontSize: 12, fontFamily: 'inherit',
}

const num: React.CSSProperties = { textAlign: 'right', whiteSpace: 'nowrap' }
const muted: React.CSSProperties = { color: 'var(--text3)', fontSize: 11 }
const rule = '1px solid var(--border2)'

const money = (n: number) => (n < 0 ? `-${fmt(-n)}` : fmt(n))
const round1 = (n: number) => Math.round(n * 10) / 10
const newId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 6)

// Empty text reports null ("no value"); the caller decides what that means.
function NumInput({ value, onChange, width, kind }: {
  value: number; onChange: (n: number | null) => void; width: number
  kind: 'avg' | 'inherited' | 'override'
}) {
  const [text, setText] = useState(String(value))
  const [focused, setFocused] = useState(false)
  useEffect(() => { if (!focused) setText(String(value)) }, [value, focused])
  const style: React.CSSProperties = {
    ...inputStyle, width,
    ...(kind === 'avg' ? { fontWeight: 600 } : {}),
    ...(kind === 'inherited' ? { color: 'var(--text3)' } : {}),
    ...(kind === 'override' ? { border: '1px solid var(--amber)' } : {}),
  }
  return (
    <input
      type="text"
      inputMode="decimal"
      value={text}
      style={style}
      onFocus={e => { setFocused(true); e.target.select() }}
      onBlur={() => setFocused(false)}
      onChange={e => {
        setText(e.target.value)
        if (e.target.value.trim() === '') { onChange(null); return }
        const n = parseFloat(e.target.value.replace(/[$,]/g, ''))
        onChange(isNaN(n) ? 0 : n)
      }}
    />
  )
}

// One editable row: an average that fills every month, plus per-month overrides on top of it.
function InputRow({ label, labelNode, avg, overrides, width, onAvg, onOverride, onReset, total, reference, actions }: {
  label?: string; labelNode?: React.ReactNode
  avg: number; overrides: Overrides; width: number
  onAvg: (n: number) => void
  onOverride: (month: number, n: number | null) => void
  onReset: () => void
  total: React.ReactNode; reference?: React.ReactNode; actions?: React.ReactNode
}) {
  const hasOverrides = overrides.some(o => o !== null)
  return (
    <tr>
      <td style={{ padding: '3px 3px', whiteSpace: 'nowrap' }}>{labelNode ?? label}</td>
      <td style={{ padding: '3px 3px', ...num }}><NumInput value={avg} width={width + 8} kind="avg" onChange={n => onAvg(n ?? 0)} /></td>
      {MONTHS.map((_, i) => (
        <td key={i} style={{ padding: '3px 3px', ...num }}>
          <NumInput value={overrides[i] ?? avg} width={width} kind={overrides[i] === null ? 'inherited' : 'override'} onChange={n => onOverride(i, n)} />
        </td>
      ))}
      <td className="amt" style={num}>{total}</td>
      <td style={{ ...num, ...muted }}>{reference ?? ''}</td>
      <td style={{ whiteSpace: 'nowrap' }}>
        {hasOverrides && (
          <button className="btn" style={{ fontSize: 10, padding: '2px 6px', marginRight: 4 }} title="Clear the month overrides — every month uses the average again" onClick={onReset}>Reset</button>
        )}
        {actions}
      </td>
    </tr>
  )
}

function SectionRow({ title, avgLabel }: { title: string; avgLabel: string }) {
  const cell: React.CSSProperties = { paddingTop: 22, borderBottom: rule }
  return (
    <tr>
      <td style={{ ...sectionLabel, ...cell }}>{title}</td>
      <td style={{ ...sectionLabel, ...cell, ...num }}>{avgLabel}</td>
      <td colSpan={COLS - 2} style={cell}></td>
    </tr>
  )
}

export function ForecastView({ projects }: { projects: Project[] }) {
  const [raw, setRaw] = useState<RawForecast | null>(null)
  const [data, setData] = useState<ForecastData | null>(null)
  const [load, setLoad] = useState<'loading' | 'ready' | 'no-table' | 'error'>('loading')
  const [loadMsg, setLoadMsg] = useState('')
  const [dirty, setDirty] = useState(false)
  const [saveState, setSaveState] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle')
  const dataRef = useRef<ForecastData | null>(null)

  useEffect(() => { dataRef.current = data }, [data])

  useEffect(() => {
    let cancelled = false
    loadForecast().then(res => {
      if (cancelled) return
      if (res.status === 'ok') { setRaw(res.data); setLoad('ready') }
      else if (res.status === 'no-table') setLoad('no-table')
      else { setLoadMsg(res.message); setLoad('error') }
    })
    return () => { cancelled = true }
  }, [])

  // Once bookings have loaded: the saved forecast (brought up to the current shape), or the
  // trailing run-rate if nothing has been saved yet.
  useEffect(() => {
    if ((load === 'ready' || load === 'no-table') && data === null && projects.length > 0) {
      setData(normalizeForecast(raw, projects))
    }
  }, [load, data, raw, projects])

  useEffect(() => {
    if (!dirty || !data || load !== 'ready') return
    const snapshot = data
    const t = setTimeout(async () => {
      setSaveState('saving')
      try {
        await saveForecast(snapshot)
        setSaveState('saved')
        if (dataRef.current === snapshot) setDirty(false)
      } catch {
        setSaveState('error')
      }
    }, 700)
    return () => clearTimeout(t)
  }, [dirty, data, load])

  const actual2026 = useMemo(() => streamActuals(projects, FORECAST_YEAR - 1), [projects])

  function edit(fn: (d: ForecastData) => ForecastData) {
    setData(d => (d ? fn(d) : d))
    setDirty(true)
  }
  const patchStream = (key: StreamKey, patch: Partial<StreamPlan>) =>
    edit(d => ({ ...d, streams: { ...d.streams, [key]: { ...d.streams[key], ...patch } } }))
  const withOverride = (o: Overrides, month: number, n: number | null, avg: number): Overrides =>
    o.map((v, i) => (i === month ? (n === null || n === avg ? null : n) : v))
  const patchExpense = (id: string, fn: (e: ExpenseLine) => ExpenseLine) =>
    edit(d => ({ ...d, expenses: d.expenses.map(e => (e.id === id ? fn(e) : e)) }))

  if (load === 'loading' || (load !== 'error' && !data)) {
    return <p style={{ fontSize: 12, color: 'var(--text3)', padding: '1.5rem 0' }}>{load === 'loading' ? 'Loading forecast…' : 'Waiting for bookings to load…'}</p>
  }
  if (load === 'error' || !data) {
    return <p style={{ fontSize: 12, color: 'var(--red)', padding: '1.5rem 0' }}>Couldn’t load the forecast: {loadMsg}</p>
  }

  const counts = STREAMS.map(s => streamCounts(data.streams[s.key]))
  const revs = STREAMS.map(s => streamRevenue(data.streams[s.key]))
  const totalDeals = MONTHS.map((_, i) => counts.reduce((t, c) => t + c[i], 0))
  const totalRev = MONTHS.map((_, i) => revs.reduce((t, r) => t + r[i], 0))
  const cogsLines = data.expenses.filter(e => e.cogs)
  const opLines = data.expenses.filter(e => !e.cogs)
  const linesTotal = (lines: ExpenseLine[]) => MONTHS.map((_, i) => lines.reduce((t, e) => t + expenseAmounts(e, totalRev)[i], 0))
  const totalCogs = linesTotal(cogsLines)
  const totalOp = linesTotal(opLines)
  const totalExp = totalCogs.map((c, i) => c + totalOp[i])
  const grossMargin = totalRev.map((r, i) => r - totalCogs[i])
  const net = totalRev.map((r, i) => r - totalExp[i])
  const actual2026Rev = MONTHS.map((_, i) => STREAMS.reduce((t, s) => t + actual2026[s.key].revenue[i], 0))

  const yearRev = sum(totalRev)
  const yearExp = sum(totalExp)
  const yearNet = yearRev - yearExp
  const yearGross = yearRev - sum(totalCogs)
  const margin = yearRev > 0 ? (yearNet / yearRev) * 100 : null
  const prior = FORECAST_YEAR - 1

  const expenseRow = (e: ExpenseLine) => {
              const nameInput = (
                <input
                  type="text"
                  value={e.name}
                  placeholder="Expense name"
                  style={{ ...inputStyle, textAlign: 'left', width: 230 }}
                  onChange={ev => patchExpense(e.id, x => ({ ...x, name: ev.target.value }))}
                />
              )
              const remove = (
                <button className="btn" style={{ fontSize: 10, padding: '2px 6px' }} title="Remove this line" onClick={() => edit(d => ({ ...d, expenses: d.expenses.filter(x => x.id !== e.id) }))}>✕</button>
              )
              if (e.pctOfRevenue) {
                // Each month is the percentage of that month's revenue, so there's nothing to override per month.
                const amounts = expenseAmounts(e, totalRev)
                return (
                  <tr key={e.id}>
                    <td style={{ padding: '3px 3px', whiteSpace: 'nowrap' }}>{nameInput}</td>
                    <td style={{ padding: '3px 3px', ...num, whiteSpace: 'nowrap' }}>
                      <NumInput value={e.avg} width={50} kind="avg" onChange={n => patchExpense(e.id, x => ({ ...x, avg: n ?? 0 }))} />
                      <span style={{ ...muted, marginLeft: 3 }}>%</span>
                    </td>
                    {amounts.map((v, i) => <td key={i} className="amt" style={{ ...num, color: 'var(--text3)' }}>{fmt(v)}</td>)}
                    <td className="amt" style={num}>{fmt(sum(amounts))}</td>
                    <td></td>
                    <td>{remove}</td>
                  </tr>
                )
              }
              return (
                <InputRow
                  key={e.id}
                  labelNode={nameInput}
                  avg={e.avg} overrides={e.overrides} width={62}
                  onAvg={n => patchExpense(e.id, x => ({ ...x, avg: n }))}
                  onOverride={(m, n) => patchExpense(e.id, x => ({ ...x, overrides: withOverride(x.overrides, m, n, x.avg) }))}
                  onReset={() => patchExpense(e.id, x => ({ ...x, overrides: noOverrides() }))}
                  total={fmt(sum(expenseAmounts(e, totalRev)))}
                  actions={remove}
                />
              )
  }

  const saveLabel =
    load === 'no-table' ? 'Not saved — one-time setup needed' :
    saveState === 'error' ? 'Save failed — will retry on next edit' :
    saveState === 'saving' ? 'Saving…' :
    dirty ? 'Unsaved changes…' :
    saveState === 'saved' ? 'Saved ✓' : ''

  const dot = (color: string) => <span style={{ display: 'inline-block', width: 8, height: 8, borderRadius: 2, background: color, marginRight: 6 }} />
  const totalCell = (v: React.ReactNode) => <span style={{ fontWeight: 700 }}>{v}</span>

  return (
    <div style={{ padding: '1.5rem 0', display: 'flex', flexDirection: 'column', gap: '1.5rem' }}>
      {load === 'no-table' && (
        <div className="import-panel">
          <div style={{ fontWeight: 500, marginBottom: 6 }}>One-time setup: create the forecast table</div>
          <div className="import-steps">
            Forecast edits work now but can’t be saved yet. Paste this into the Supabase SQL editor and run it once, then reload.
          </div>
          <pre style={{ fontSize: 11, background: 'var(--surface2)', padding: '8px 10px', borderRadius: 'var(--radius)', overflowX: 'auto', margin: '8px 0' }}>{FORECAST_SETUP_SQL}</pre>
          <button className="btn" onClick={() => navigator.clipboard?.writeText(FORECAST_SETUP_SQL)}>Copy SQL</button>
        </div>
      )}

      <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
        <div style={sectionLabel}>{FORECAST_YEAR} Forecast — booked revenue by service, less expenses</div>
        <span style={{ ...muted, marginLeft: 'auto' }}>{saveLabel}</span>
        <button
          className="btn"
          style={{ fontSize: 11, padding: '3px 8px' }}
          title={`Reset every service's average and prices to its Jul–Dec ${prior} run-rate and clear month overrides`}
          onClick={() => {
            if (window.confirm(`Reset all revenue inputs to the Jul–Dec ${prior} run-rate and clear month overrides? Your expense lines are kept.`)) {
              edit(d => ({ ...d, streams: defaultStreams(projects) }))
            }
          }}
        >
          Reset revenue to run-rate
        </button>
      </div>

      <div className="metrics">
        <div className="metric"><div className="metric-label">{FORECAST_YEAR} revenue</div><div className="metric-value green">{fmt(yearRev)}</div></div>
        <div className="metric"><div className="metric-label">{prior} booked (these services)</div><div className="metric-value">{fmt(sum(actual2026Rev))}</div></div>
        <div className="metric"><div className="metric-label">Expenses</div><div className="metric-value amber">{fmt(yearExp)}</div></div>
        <div className="metric"><div className="metric-label">Net</div><div className="metric-value" style={{ color: yearNet < 0 ? 'var(--red)' : undefined }}>{money(yearNet)}</div></div>
        <div className="metric"><div className="metric-label">Margin</div><div className="metric-value">{margin === null ? '—' : `${Math.round(margin)}%`}</div></div>
      </div>

      <div className="table-wrap">
        <table style={{ minWidth: 'auto', tableLayout: 'auto' }}>
          <thead>
            <tr>
              <th style={{ textAlign: 'left' }}></th>
              <th style={num}>Avg</th>
              {MONTHS.map(m => <th key={m} style={num}>{m}</th>)}
              <th style={num}>{FORECAST_YEAR}</th>
              <th style={num}>{prior}</th>
              <th></th>
            </tr>
          </thead>

          <tbody>
            <SectionRow title="Deals (#)" avgLabel="Avg #" />
            {STREAMS.map((s, si) => {
              const plan = data.streams[s.key]
              return (
                <InputRow
                  key={s.key}
                  labelNode={<span style={{ fontWeight: 600 }}>{dot(s.color)}{s.label}</span>}
                  avg={plan.avgCount} overrides={plan.countOverrides} width={52}
                  onAvg={n => patchStream(s.key, { avgCount: n })}
                  onOverride={(m, n) => patchStream(s.key, { countOverrides: withOverride(plan.countOverrides, m, n, plan.avgCount) })}
                  onReset={() => patchStream(s.key, { countOverrides: noOverrides() })}
                  total={round1(sum(counts[si]))}
                  reference={(() => {
                    const a = actual2026[s.key]
                    return sum(a.count) > 0 ? `${sum(a.count)} @ ${fmt(sum(a.revenue) / sum(a.count))}` : '—'
                  })()}
                />
              )
            })}
            <tr>
              <td style={{ borderTop: rule, fontWeight: 700 }}>Total deals</td>
              <td style={{ borderTop: rule }}></td>
              {totalDeals.map((v, i) => <td key={i} className="amt" style={{ ...num, borderTop: rule, fontWeight: 700 }}>{round1(v)}</td>)}
              <td className="amt" style={{ ...num, borderTop: rule, fontWeight: 700 }}>{round1(sum(totalDeals))}</td>
              <td style={{ ...num, ...muted, borderTop: rule }}>{STREAMS.reduce((t, s) => t + sum(actual2026[s.key].count), 0)}</td>
              <td style={{ borderTop: rule }}></td>
            </tr>

          </tbody>

          <tbody>
            <SectionRow title="Revenue ($) = deals × avg price" avgLabel="Avg price" />
            {STREAMS.map((s, si) => (
              <tr key={s.key}>
                <td style={{ padding: '3px 3px', fontWeight: 600, whiteSpace: 'nowrap' }}>{dot(s.color)}{s.label}</td>
                <td style={{ padding: '3px 3px', ...num }}>
                  <NumInput value={data.streams[s.key].avgPrice} width={70} kind="avg" onChange={n => patchStream(s.key, { avgPrice: n ?? 0 })} />
                </td>
                {revs[si].map((v, i) => <td key={i} className="amt" style={num}>{fmt(v)}</td>)}
                <td className="amt" style={{ ...num, fontWeight: 600 }}>{fmt(sum(revs[si]))}</td>
                <td style={{ ...num, ...muted }}>{fmt(sum(actual2026[s.key].revenue))}</td>
                <td></td>
              </tr>
            ))}
            <tr>
              <td style={{ borderTop: rule, fontWeight: 700 }}>Total revenue</td>
              <td style={{ borderTop: rule }}></td>
              {totalRev.map((v, i) => <td key={i} className="amt" style={{ ...num, borderTop: rule, fontWeight: 700 }}>{fmt(v)}</td>)}
              <td className="amt" style={{ ...num, borderTop: rule, fontWeight: 700 }}>{fmt(yearRev)}</td>
              <td style={{ ...num, ...muted, borderTop: rule }}>{fmt(sum(actual2026Rev))}</td>
              <td style={{ borderTop: rule }}></td>
            </tr>
            <tr>
              <td style={muted}>{prior} booked, by month</td>
              <td></td>
              {actual2026Rev.map((v, i) => <td key={i} style={{ ...num, ...muted }}>{fmt(v)}</td>)}
              <td></td><td></td><td></td>
            </tr>
          </tbody>

          <tbody>
            <SectionRow title="Cost of revenue ($)" avgLabel="Avg / mo" />
            {cogsLines.map(expenseRow)}
            <tr>
              <td style={{ borderTop: rule, fontWeight: 700 }}>Gross margin</td>
              <td style={{ borderTop: rule }}></td>
              {grossMargin.map((v, i) => <td key={i} className="amt" style={{ ...num, borderTop: rule, fontWeight: 700 }}>{money(v)}</td>)}
              <td className="amt" style={{ ...num, borderTop: rule, fontWeight: 700 }}>{money(yearGross)}</td>
              <td style={{ borderTop: rule }}></td><td style={{ borderTop: rule }}></td>
            </tr>
            <tr>
              <td style={muted}>Gross margin %</td>
              <td></td>
              {grossMargin.map((v, i) => <td key={i} style={{ ...num, ...muted }}>{totalRev[i] > 0 ? `${Math.round((v / totalRev[i]) * 100)}%` : '—'}</td>)}
              <td style={{ ...num, ...muted }}>{yearRev > 0 ? `${Math.round((yearGross / yearRev) * 100)}%` : '—'}</td>
              <td></td><td></td>
            </tr>
          </tbody>

          <tbody>
            <SectionRow title="Operating expenses ($)" avgLabel="Avg / mo" />
            {opLines.map(expenseRow)}
            {opLines.length === 0 && (
              <tr><td colSpan={COLS} style={muted}>No expense lines yet.</td></tr>
            )}
            <tr>
              <td colSpan={COLS} style={{ padding: '3px 3px' }}>
                <button className="btn" style={{ fontSize: 11, padding: '3px 8px' }} onClick={() => edit(d => ({ ...d, expenses: [...d.expenses, { id: newId(), name: '', avg: 0, overrides: noOverrides() }] }))}>+ Add expense line</button>
              </td>
            </tr>
            <tr>
              <td style={{ borderTop: rule, fontWeight: 700 }}>Total operating expenses</td>
              <td style={{ borderTop: rule }}></td>
              {totalOp.map((v, i) => <td key={i} className="amt" style={{ ...num, borderTop: rule, fontWeight: 700 }}>{fmt(v)}</td>)}
              <td className="amt" style={{ ...num, borderTop: rule, fontWeight: 700 }}>{fmt(sum(totalOp))}</td>
              <td style={{ borderTop: rule }}></td><td style={{ borderTop: rule }}></td>
            </tr>
          </tbody>

          <tfoot>
            <tr>
              <td style={{ fontWeight: 700 }}>Net (gross margin − operating expenses)</td>
              <td></td>
              {net.map((v, i) => <td key={i} className="amt" style={{ ...num, fontWeight: 700, color: v < 0 ? 'var(--red)' : 'var(--green)' }}>{money(v)}</td>)}
              <td className="amt" style={{ ...num, fontWeight: 700, color: yearNet < 0 ? 'var(--red)' : 'var(--green)' }}>{totalCell(money(yearNet))}</td>
              <td></td><td></td>
            </tr>
          </tfoot>
        </table>
      </div>

      <p style={{ ...muted, margin: 0 }}>
        Set the <b>Avg</b> and every month follows it. Type in a month to override just that month (it turns amber); clear the cell, or use Reset, to go back to the average.
        Revenue = deals × avg price and is booked, the same as the KPIs. Starting values are each service’s Jul–Dec {prior} run-rate; the {prior} column shows full-year deals @ average price, and revenue.
      </p>
    </div>
  )
}
