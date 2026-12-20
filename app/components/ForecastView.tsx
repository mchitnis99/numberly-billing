'use client'

import { useState, useEffect, useMemo, useRef } from 'react'
import { Project, fmt } from '../lib/data'
import {
  FORECAST_YEAR, MONTHS, STREAMS, FORECAST_SETUP_SQL,
  ForecastData, ExpenseLine, StreamKey, StreamPlan,
  sum, streamRevenue, streamActuals, defaultForecast, defaultStreams, loadForecast, saveForecast,
} from '../lib/forecast'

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

function NumInput({ value, onChange, width = 62 }: { value: number; onChange: (n: number) => void; width?: number }) {
  const [text, setText] = useState(String(value))
  const [focused, setFocused] = useState(false)
  useEffect(() => { if (!focused) setText(String(value)) }, [value, focused])
  return (
    <input
      type="text"
      inputMode="decimal"
      value={text}
      style={{ ...inputStyle, width }}
      onFocus={e => { setFocused(true); e.target.select() }}
      onBlur={() => setFocused(false)}
      onChange={e => {
        setText(e.target.value)
        const n = parseFloat(e.target.value.replace(/[$,]/g, ''))
        onChange(isNaN(n) ? 0 : n)
      }}
    />
  )
}

const money = (n: number) => (n < 0 ? `-${fmt(-n)}` : fmt(n))

const newId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 6)

export function ForecastView({ projects }: { projects: Project[] }) {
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
      if (res.status === 'ok') { setData(res.data); setLoad('ready') }
      else if (res.status === 'no-table') setLoad('no-table')
      else { setLoadMsg(res.message); setLoad('error') }
    })
    return () => { cancelled = true }
  }, [])

  // No saved forecast yet: start from the trailing run-rate once bookings have loaded.
  useEffect(() => {
    if ((load === 'ready' || load === 'no-table') && data === null && projects.length > 0) {
      setData(defaultForecast(projects))
    }
  }, [load, data, projects])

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
  function setStream(key: StreamKey, field: keyof StreamPlan, month: number, value: number) {
    edit(d => ({ ...d, streams: { ...d.streams, [key]: { ...d.streams[key], [field]: d.streams[key][field].map((v, i) => (i === month ? value : v)) } } }))
  }
  function fillStream(key: StreamKey, field: keyof StreamPlan) {
    edit(d => ({ ...d, streams: { ...d.streams, [key]: { ...d.streams[key], [field]: Array(12).fill(d.streams[key][field][0]) } } }))
  }
  function setExpense(id: string, patch: Partial<ExpenseLine>) {
    edit(d => ({ ...d, expenses: d.expenses.map(e => (e.id === id ? { ...e, ...patch } : e)) }))
  }
  function setExpenseMonth(id: string, month: number, value: number) {
    edit(d => ({ ...d, expenses: d.expenses.map(e => (e.id === id ? { ...e, amounts: e.amounts.map((v, i) => (i === month ? value : v)) } : e)) }))
  }

  if (load === 'loading' || (load !== 'error' && !data)) {
    return <p style={{ fontSize: 12, color: 'var(--text3)', padding: '1.5rem 0' }}>{load === 'loading' ? 'Loading forecast…' : 'Waiting for bookings to load…'}</p>
  }
  if (load === 'error' || !data) {
    return <p style={{ fontSize: 12, color: 'var(--red)', padding: '1.5rem 0' }}>Couldn’t load the forecast: {loadMsg}</p>
  }

  const revByStream = STREAMS.map(s => streamRevenue(data.streams[s.key]))
  const totalRev = MONTHS.map((_, i) => revByStream.reduce((t, r) => t + r[i], 0))
  const totalExp = MONTHS.map((_, i) => data.expenses.reduce((t, e) => t + (e.amounts[i] || 0), 0))
  const net = totalRev.map((r, i) => r - totalExp[i])
  const actual2026Total = MONTHS.map((_, i) => STREAMS.reduce((t, s) => t + actual2026[s.key].revenue[i], 0))

  const yearRev = sum(totalRev)
  const yearExp = sum(totalExp)
  const yearNet = yearRev - yearExp
  const margin = yearRev > 0 ? (yearNet / yearRev) * 100 : null

  const saveLabel =
    load === 'no-table' ? 'Not saved — one-time setup needed' :
    saveState === 'error' ? 'Save failed — will retry on next edit' :
    saveState === 'saving' ? 'Saving…' :
    dirty ? 'Unsaved changes…' :
    saveState === 'saved' ? 'Saved ✓' : ''

  const cell: React.CSSProperties = { padding: '3px 3px' }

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
        <div style={sectionLabel}>{FORECAST_YEAR} Forecast — booked revenue by stream, less expenses</div>
        <span style={{ ...muted, marginLeft: 'auto' }}>{saveLabel}</span>
        <button
          className="btn"
          style={{ fontSize: 11, padding: '3px 8px' }}
          title={`Reset the three revenue streams to their Jul–Dec ${FORECAST_YEAR - 1} run-rate`}
          onClick={() => {
            if (window.confirm(`Reset all revenue inputs to the Jul–Dec ${FORECAST_YEAR - 1} run-rate? Your expense lines are kept.`)) {
              edit(d => ({ ...d, streams: defaultStreams(projects) }))
            }
          }}
        >
          Reset revenue to run-rate
        </button>
      </div>

      <div className="metrics">
        <div className="metric"><div className="metric-label">{FORECAST_YEAR} revenue</div><div className="metric-value green">{fmt(yearRev)}</div></div>
        <div className="metric"><div className="metric-label">{FORECAST_YEAR - 1} booked (these streams)</div><div className="metric-value">{fmt(sum(actual2026Total))}</div></div>
        <div className="metric"><div className="metric-label">Expenses</div><div className="metric-value amber">{fmt(yearExp)}</div></div>
        <div className="metric"><div className="metric-label">Net</div><div className="metric-value" style={{ color: yearNet < 0 ? 'var(--red)' : undefined }}>{money(yearNet)}</div></div>
        <div className="metric"><div className="metric-label">Margin</div><div className="metric-value">{margin === null ? '—' : `${Math.round(margin)}%`}</div></div>
      </div>

      <div className="table-wrap">
        <table style={{ minWidth: 'auto', tableLayout: 'auto' }}>
          <thead>
            <tr>
              <th style={{ textAlign: 'left' }}></th>
              {MONTHS.map(m => <th key={m} style={num}>{m}</th>)}
              <th style={num}>{FORECAST_YEAR}</th>
              <th></th>
            </tr>
          </thead>
          <tbody>
            {STREAMS.map((s, si) => {
              const plan = data.streams[s.key]
              const rev = revByStream[si]
              const deals = sum(plan.count)
              const act = actual2026[s.key]
              const top: React.CSSProperties = { borderTop: '1px solid var(--border2)' }
              return [
                <tr key={`${s.key}-n`}>
                  <td style={{ ...top, fontWeight: 600, whiteSpace: 'nowrap' }}>
                    <span style={{ display: 'inline-block', width: 8, height: 8, borderRadius: 2, background: s.color, marginRight: 6 }} />{s.label}
                    <span style={{ ...muted, fontWeight: 400 }}> · # deals</span>
                  </td>
                  {MONTHS.map((_, i) => <td key={i} style={{ ...cell, ...top, ...num }}><NumInput value={plan.count[i]} onChange={v => setStream(s.key, 'count', i, v)} /></td>)}
                  <td className="amt" style={{ ...top, ...num }}>{Math.round(deals * 10) / 10}</td>
                  <td style={top}><button className="btn" style={{ fontSize: 10, padding: '2px 6px' }} title="Copy Jan to every month" onClick={() => fillStream(s.key, 'count')}>Fill</button></td>
                </tr>,
                <tr key={`${s.key}-p`}>
                  <td style={{ ...muted, paddingLeft: 22 }}>avg price ($)</td>
                  {MONTHS.map((_, i) => <td key={i} style={{ ...cell, ...num }}><NumInput value={plan.price[i]} onChange={v => setStream(s.key, 'price', i, v)} width={68} /></td>)}
                  <td className="amt" style={num}>{deals > 0 ? fmt(sum(rev) / deals) : '—'}</td>
                  <td><button className="btn" style={{ fontSize: 10, padding: '2px 6px' }} title="Copy Jan to every month" onClick={() => fillStream(s.key, 'price')}>Fill</button></td>
                </tr>,
                <tr key={`${s.key}-r`}>
                  <td style={{ paddingLeft: 22, fontWeight: 600 }}>revenue</td>
                  {rev.map((v, i) => <td key={i} className="amt" style={{ ...num, fontWeight: 600 }}>{fmt(v)}</td>)}
                  <td className="amt" style={{ ...num, fontWeight: 600 }}>{fmt(sum(rev))}</td>
                  <td></td>
                </tr>,
                <tr key={`${s.key}-a`}>
                  <td style={{ ...muted, paddingLeft: 22 }}>{FORECAST_YEAR - 1} actual (# · $)</td>
                  {MONTHS.map((_, i) => <td key={i} style={{ ...num, ...muted }}>{act.count[i] ? `${act.count[i]} · ${fmt(act.revenue[i])}` : '—'}</td>)}
                  <td style={{ ...num, ...muted }}>{sum(act.count)} · {fmt(sum(act.revenue))}</td>
                  <td></td>
                </tr>,
              ]
            })}

            <tr>
              <td style={{ borderTop: '1px solid var(--border2)', fontWeight: 700 }}>Total revenue</td>
              {totalRev.map((v, i) => <td key={i} className="amt" style={{ ...num, borderTop: '1px solid var(--border2)', fontWeight: 700 }}>{fmt(v)}</td>)}
              <td className="amt" style={{ ...num, borderTop: '1px solid var(--border2)', fontWeight: 700 }}>{fmt(yearRev)}</td>
              <td style={{ borderTop: '1px solid var(--border2)' }}></td>
            </tr>
            <tr>
              <td style={muted}>{FORECAST_YEAR - 1} booked (these streams)</td>
              {actual2026Total.map((v, i) => <td key={i} style={{ ...num, ...muted }}>{fmt(v)}</td>)}
              <td style={{ ...num, ...muted }}>{fmt(sum(actual2026Total))}</td>
              <td></td>
            </tr>

            <tr><td colSpan={15} style={{ ...sectionLabel, paddingTop: 20 }}>Expenses</td></tr>
            {data.expenses.map(e => (
              <tr key={e.id}>
                <td style={cell}>
                  <input
                    type="text"
                    value={e.name}
                    placeholder="Expense name"
                    style={{ ...inputStyle, textAlign: 'left', width: 190 }}
                    onChange={ev => setExpense(e.id, { name: ev.target.value })}
                  />
                </td>
                {MONTHS.map((_, i) => <td key={i} style={{ ...cell, ...num }}><NumInput value={e.amounts[i] || 0} onChange={v => setExpenseMonth(e.id, i, v)} width={68} /></td>)}
                <td className="amt" style={num}>{fmt(sum(e.amounts))}</td>
                <td style={{ whiteSpace: 'nowrap' }}>
                  <button className="btn" style={{ fontSize: 10, padding: '2px 6px', marginRight: 4 }} title="Copy Jan to every month" onClick={() => setExpense(e.id, { amounts: Array(12).fill(e.amounts[0] || 0) })}>Fill</button>
                  <button className="btn" style={{ fontSize: 10, padding: '2px 6px' }} title="Remove this line" onClick={() => edit(d => ({ ...d, expenses: d.expenses.filter(x => x.id !== e.id) }))}>✕</button>
                </td>
              </tr>
            ))}
            {data.expenses.length === 0 && (
              <tr><td colSpan={15} style={muted}>No expense lines yet.</td></tr>
            )}
            <tr>
              <td colSpan={15} style={cell}>
                <button className="btn" style={{ fontSize: 11, padding: '3px 8px' }} onClick={() => edit(d => ({ ...d, expenses: [...d.expenses, { id: newId(), name: '', amounts: Array(12).fill(0) }] }))}>+ Add expense line</button>
              </td>
            </tr>
            <tr>
              <td style={{ borderTop: '1px solid var(--border2)', fontWeight: 700 }}>Total expenses</td>
              {totalExp.map((v, i) => <td key={i} className="amt" style={{ ...num, borderTop: '1px solid var(--border2)', fontWeight: 700 }}>{fmt(v)}</td>)}
              <td className="amt" style={{ ...num, borderTop: '1px solid var(--border2)', fontWeight: 700 }}>{fmt(yearExp)}</td>
              <td style={{ borderTop: '1px solid var(--border2)' }}></td>
            </tr>
          </tbody>
          <tfoot>
            <tr>
              <td style={{ fontWeight: 700 }}>Net (revenue − expenses)</td>
              {net.map((v, i) => <td key={i} className="amt" style={{ ...num, fontWeight: 700, color: v < 0 ? 'var(--red)' : 'var(--green)' }}>{money(v)}</td>)}
              <td className="amt" style={{ ...num, fontWeight: 700, color: yearNet < 0 ? 'var(--red)' : 'var(--green)' }}>{money(yearNet)}</td>
              <td></td>
            </tr>
          </tfoot>
        </table>
      </div>

      <p style={{ ...muted, margin: 0 }}>
        Revenue is on a booked basis, the same as the KPIs. Starting values are the Jul–Dec {FORECAST_YEAR - 1} run-rate for each stream; edit any month, or use Fill to copy January across the year.
      </p>
    </div>
  )
}
