'use client'

import { Fragment, useEffect, useMemo, useState } from 'react'
import { Project, fmt } from '../lib/data'
import {
  BUDGET_YEAR, MONTHS, UNMATCHED, Budget, assignKey, billedLines, budgetBilled, budgetBilledByMonth, bankActuals, categorize, serviceActuals,
  parseBudgetCSV, parseMercuryCSV, saveBudget, saveMercury,
} from '../lib/budget'
import { BudgetData } from './useBudget'

// One table row: budget by month, actual by month (null = nothing to compare yet).
type Row = {
  label: string
  budget: number[]
  full: number
  actual: (number | null)[]
  cost?: boolean      // for costs, spending less than budget is "better"
  total?: boolean
  balance?: boolean   // a balance at month end, so there is no year-to-date
  noDelta?: boolean   // a reconciling line, neither better nor worse
}
type Section = { title?: string; rows: Row[] }

const money = (n: number) => n < 0 ? `(${fmt(Math.abs(n))})` : fmt(n)
const cell = (n: number | null) => n === null ? '—' : Math.round(n) === 0 ? '–' : money(Math.round(n))
const sum = (ns: number[]) => ns.reduce((s, n) => s + n, 0)
const day = (iso: string) => {
  const [y, m, d] = iso.slice(0, 10).split('-')
  return `${MONTHS[+m - 1]} ${+d}, ${y}`
}

function Delta({ budget, actual, cost }: { budget: number; actual: number | null; cost?: boolean }) {
  if (actual === null) return <td />
  const d = Math.round(cost ? budget - actual : actual - budget)
  return <td style={{ color: d < 0 ? 'var(--red)' : d > 0 ? 'var(--green)' : 'var(--text3)' }}>{cell(d)}</td>
}

export function BudgetView({ projects, data }: { projects: Project[]; data: BudgetData }) {
  const { budget, mercury, source, loading, setBudget, setMercury, reload } = data
  const [uploadError, setError] = useState('')
  const error = uploadError || data.error
  const [view, setView] = useState<'month' | 'year'>('month')
  const [month, setMonth] = useState<number | null>(null)  // null = latest month with bank data
  const [showPayees, setShowPayees] = useState(false)

  useEffect(() => { reload() }, [reload])  // pick up sheet edits each time the tab is opened

  function upload<T>(parse: (text: string) => T, apply: (parsed: T) => Promise<void>) {
    return async (e: React.ChangeEvent<HTMLInputElement>) => {
      const input = e.target
      const file = input.files?.[0]
      if (!file) return
      setError('')
      try {
        await apply(parse(await file.text()))
      } catch (err) {
        setError(err instanceof Error ? err.message : (err as { message?: string }).message || 'Upload failed')
      }
      input.value = ''  // so the same file can be chosen again
    }
  }

  const uploadBudget = upload(parseBudgetCSV, async b => { await saveBudget(b); setBudget(b) })
  // A new export replaces the old transactions; payee choices are kept.
  const uploadMercury = upload(parseMercuryCSV, async txns => {
    const next = { txns, assign: mercury?.assign || {}, uploadedAt: new Date().toISOString() }
    await saveMercury(next)
    setMercury(next)
  })

  async function assignPayee(key: string, category: string) {
    if (!mercury) return
    const next = { ...mercury, assign: { ...mercury.assign, [key]: category } }
    setMercury(next)
    try { await saveMercury(next) }
    catch { setError('Couldn’t save that choice. Reload and try again.') }
  }

  const lastBankMonth = mercury?.txns.reduce((m, t) => Math.max(m, +t.d.slice(5, 7) - 1), 0) ?? 0
  const sel = month ?? lastBankMonth

  const sections = useMemo((): Section[] => {
    if (!budget) return []
    const bank = mercury ? bankActuals(mercury, budget) : null
    const services = serviceActuals(projects, budget)
    const now = new Date()
    const started = (i: number) => now.getFullYear() > BUDGET_YEAR || (now.getFullYear() === BUDGET_YEAR && now.getMonth() >= i)

    const fromBank = (f: (i: number) => number) => MONTHS.map((_, i) => bank?.hasData[i] ? f(i) : null)
    const revenue = (i: number) => bank!.upwork[i] + bank!.stripe[i] + bank!.bank[i]
    const margin = (i: number) => revenue(i) - bank!.upworkFees[i] - bank!.stripeFees[i]
    const spend = (i: number) => sum(budget.opex.map(l => bank!.opex[l.label][i])) + bank!.uncategorizedOut[i]

    const budgetMargin = budget.totalRevenue.months.map((n, i) => n - budget.upworkFees.months[i] - budget.stripeFees.months[i])
    const marginFull = budget.totalRevenue.total - budget.upworkFees.total - budget.stripeFees.total
    const budgetSpend = MONTHS.map((_, i) => sum(budget.opex.map(l => l.months[i])))
    const spendFull = sum(budget.opex.map(l => l.total))

    // Cash at month end: opening balance plus everything that moved through the bank since January.
    let running = budget.openingCash
    const cash = MONTHS.map((_, i) => {
      if (!bank?.hasData[i]) return null
      running = budget.openingCash + sum(bank.netCash.slice(0, i + 1))
      return running
    })

    const zero = MONTHS.map(() => 0)
    const serviceRow = (l: Budget['services'][number]): Row => ({
      label: l.label, budget: l.months, full: l.total,
      actual: MONTHS.map((_, i) => services[l.label] && (started(i) || bank?.hasData[i]) ? services[l.label][i] : null),
    })
    // This year's work is subtotalled before the adjustments for cash that belongs to other years' work.
    const billed = billedLines(budget)
    const serviceRows: Row[] = [
      ...billed.map(serviceRow),
      {
        label: `Total ${BUDGET_YEAR} services`, total: true, budget: budgetBilledByMonth(budget), full: budgetBilled(budget),
        actual: MONTHS.map((_, i) => started(i) || bank?.hasData[i] ? sum(billed.map(l => services[l.label][i])) : null),
      },
      ...budget.services.filter(l => !billed.includes(l)).map(serviceRow),
    ]
    // With bank data the total is what arrived; before that, what this app shows as paid.
    const matched = (i: number) => sum(budget.services.map(l => services[l.label]?.[i] ?? 0))
    const collected = (i: number) => bank?.hasData[i] ? revenue(i) : started(i) ? matched(i) + services[UNMATCHED][i] : null
    serviceRows.push({
      label: UNMATCHED, budget: zero, full: 0, noDelta: true,
      actual: MONTHS.map((_, i) => { const total = collected(i); return total === null ? null : total - matched(i) }),
    }, {
      label: 'Total revenue', total: true, budget: budget.totalRevenue.months, full: budget.totalRevenue.total,
      actual: MONTHS.map((_, i) => collected(i)),
    })

    const platform = (label: string, line: Budget['platform']['bank'], key: 'upwork' | 'stripe' | 'bank'): Row =>
      ({ label, budget: line.months, full: line.total, actual: fromBank(i => bank![key][i]) })

    return [
      { title: 'Revenue by service (paid invoices in this app)', rows: serviceRows },
      { title: 'Revenue by payment platform (Mercury)', rows: [
        platform('Upwork', budget.platform.upwork, 'upwork'),
        platform('Stripe', budget.platform.stripe, 'stripe'),
        platform('Bank transfers', budget.platform.bank, 'bank'),
        { label: 'Total revenue', total: true, budget: budget.totalRevenue.months, full: budget.totalRevenue.total, actual: fromBank(revenue) },
      ] },
      { rows: [
        { label: 'Upwork fees (estimated)', cost: true, budget: budget.upworkFees.months, full: budget.upworkFees.total, actual: fromBank(i => bank!.upworkFees[i]) },
        { label: 'Stripe fees (estimated)', cost: true, budget: budget.stripeFees.months, full: budget.stripeFees.total, actual: fromBank(i => bank!.stripeFees[i]) },
        { label: 'Gross margin', total: true, budget: budgetMargin, full: marginFull, actual: fromBank(margin) },
      ] },
      { title: 'Expenses', rows: [
        ...budget.opex.map(l => ({ label: l.label, cost: true, budget: l.months, full: l.total, actual: fromBank(i => bank!.opex[l.label][i]) })),
        { label: 'Uncategorized', cost: true, budget: zero, full: 0, actual: fromBank(i => bank!.uncategorizedOut[i]) },
        { label: 'Total expenses', total: true, cost: true, budget: budgetSpend, full: spendFull, actual: fromBank(spend) },
      ] },
      { rows: [
        { label: 'Net income', total: true, budget: budgetMargin.map((n, i) => n - budgetSpend[i]), full: marginFull - spendFull, actual: fromBank(i => margin(i) - spend(i)) },
        { label: 'Cash at month end', total: true, balance: true, budget: budget.endingCash.months, full: budget.endingCash.months[11], actual: cash },
      ] },
    ]
  }, [budget, mercury, projects])

  // Every payee in the bank data, with the category it currently falls in.
  const payees = useMemo(() => {
    if (!budget || !mercury) return []
    const map = new Map<string, { key: string; name: string; out: boolean; total: number; count: number; category: string }>()
    for (const t of mercury.txns) {
      const key = assignKey(t.p, t.a)
      const row = map.get(key) || { key, name: t.p, out: t.a < 0, total: 0, count: 0, category: categorize(t, mercury.assign, budget) }
      row.total += Math.abs(t.a)
      row.count += 1
      map.set(key, row)
    }
    return [...map.values()].sort((a, b) => b.total - a.total)
  }, [budget, mercury])
  const unknown = payees.filter(p => !p.category)

  // Full-year view: actuals for finished months that have bank data, budget for the rest.
  const now = new Date()
  const finished = now.getFullYear() > BUDGET_YEAR ? 12 : now.getFullYear() === BUDGET_YEAR ? now.getMonth() : 0
  const bankMonths = new Set(mercury?.txns.map(t => +t.d.slice(5, 7) - 1))
  const closed = MONTHS.map((_, i) => i < finished && bankMonths.has(i))
  const lastClosed = closed.lastIndexOf(true)
  const rolling = (r: Row) => MONTHS.map((_, i) => {
    if (closed[i]) return r.actual[i] ?? 0
    // Cash carries forward from the last real balance, moving as the budget says it will.
    if (r.balance && lastClosed >= 0 && i > lastClosed) return (r.actual[lastClosed] ?? 0) + r.budget[i] - r.budget[lastClosed]
    return r.budget[i]
  })
  const plain = (n: number) => {
    const v = Math.round(n)
    return v === 0 ? '–' : v < 0 ? `(${Math.abs(v).toLocaleString('en-US')})` : v.toLocaleString('en-US')
  }

  if (loading) return <p style={{ fontSize: 12, color: 'var(--text3)', padding: '1.5rem 0' }}>Loading budget…</p>

  if (source === 'restricted') return <p style={{ fontSize: 12, color: 'var(--text2)', padding: '1.5rem 0' }}>The budget is limited to certain people.</p>

  const uploadButton = (label: string, onChange: (e: React.ChangeEvent<HTMLInputElement>) => void) => (
    <label className="btn" style={{ cursor: 'pointer' }}>
      {label}
      <input type="file" accept=".csv" onChange={onChange} style={{ display: 'none' }} />
    </label>
  )

  const payeeTable = (list: typeof payees) => (
    <table className="budget-table" style={{ maxWidth: 720 }}>
      <tbody>
        {list.map(p => (
          <tr key={p.key}>
            <td className="name">{p.name}</td>
            <td style={{ width: 130 }}>{p.out ? 'paid out' : 'received'} {fmt(p.total)}</td>
            <td style={{ width: 70, color: 'var(--text3)' }}>{p.count}×</td>
            <td style={{ width: 250 }}>
              <select value={p.category} onChange={e => assignPayee(p.key, e.target.value)} style={{ fontSize: 11, fontFamily: 'inherit', width: '100%' }}>
                <option value="">Choose…</option>
                {!p.out && <><option value="upwork">Revenue: Upwork</option><option value="stripe">Revenue: Stripe</option><option value="bank">Revenue: bank transfer</option></>}
                {p.out && <option value="stripe">Revenue: Stripe (debit)</option>}
                {budget!.opex.map(l => <option key={l.label} value={l.label}>{l.label}</option>)}
                <option value="ignore">Ignore (not income or expense)</option>
              </select>
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  )

  return (
    <div style={{ padding: '1.5rem 0' }}>
      <style>{`
        .budget-table { width: 100%; min-width: 0; table-layout: auto; border-collapse: collapse; font-size: 12px; }
        .budget-table th, .budget-table td { padding: 4px 8px; text-align: right; font-variant-numeric: tabular-nums; border-bottom: 0.5px solid var(--border); overflow: visible; }
        .budget-table th { font-size: 10px; text-transform: uppercase; letter-spacing: 0.04em; color: var(--text3); }
        .budget-table .name { text-align: left; white-space: normal; }
        .budget-table tr.total td { font-weight: 700; background: var(--surface2); }
        .budget-table tr.section td { text-align: left; font-weight: 600; padding-top: 14px; }
        .budget-table.month { max-width: 920px; }
        .budget-table.year { font-size: 11px; }
        .budget-table.year th, .budget-table.year td { padding: 4px 4px; }
        .budget-table .actual { background: rgba(55, 138, 221, 0.14); }
      `}</style>

      <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', marginBottom: 10 }}>
        {budget && (['month', 'year'] as const).map(v => (
          <button key={v} className={`btn ${view === v ? 'btn-primary' : ''}`} onClick={() => setView(v)}>{v === 'month' ? 'Month & YTD' : 'Full year'}</button>
        ))}
        {budget && view === 'month' && (
          <select value={sel} onChange={e => setMonth(+e.target.value)} style={{ fontSize: 12, fontFamily: 'inherit', padding: '4px 8px' }}>
            {MONTHS.map((m, i) => <option key={m} value={i}>{m} {BUDGET_YEAR}</option>)}
          </select>
        )}
        {source === 'upload' && uploadButton(budget ? 'Update budget (CSV)' : 'Upload budget (CSV)', uploadBudget)}
        {budget && uploadButton(mercury ? 'Update Mercury (CSV)' : 'Upload Mercury (CSV)', uploadMercury)}
        <span style={{ fontSize: 11, color: 'var(--text3)' }}>
          {budget && (source === 'sheet' ? 'Budget read live from your Google Sheet' : `Budget uploaded ${day(budget.uploadedAt)}`)}
          {mercury && ` · Mercury through ${day(mercury.txns.reduce((d, t) => t.d > d ? t.d : d, ''))}`}
        </span>
      </div>
      {error && <p style={{ fontSize: 12, color: 'var(--red)', marginBottom: 8 }}>{error}</p>}

      {!budget ? source === 'upload' && (
        <p style={{ fontSize: 12, color: 'var(--text2)', maxWidth: 560 }}>
          In your Google Sheet, open the <b>Budget {BUDGET_YEAR}</b> tab, choose File → Download → Comma Separated Values, and upload that file here.
        </p>
      ) : (
        <>
          {unknown.length > 0 && (
            <div style={{ border: '1px solid var(--amber)', borderRadius: 'var(--radius)', padding: '8px 12px', marginBottom: 12 }}>
              <div style={{ fontSize: 12, fontWeight: 600, marginBottom: 6 }}>{unknown.length} payee{unknown.length > 1 ? 's' : ''} to categorize</div>
              {payeeTable(unknown)}
            </div>
          )}

          {view === 'year' ? (
            <>
              <p style={{ fontSize: 11, color: 'var(--text3)', margin: '0 0 6px' }}>
                {lastClosed < 0 ? 'Budget by month. Shaded actuals replace it as months finish and you upload Mercury.' : 'Shaded months are actuals; the rest are budget.'}
              </p>
              <div style={{ overflowX: 'auto' }}>
                <table className="budget-table year">
                  <thead>
                    <tr>
                      <th className="name">{BUDGET_YEAR}</th>
                      {MONTHS.map((m, i) => <th key={m} className={closed[i] ? 'actual' : undefined}>{m}</th>)}
                      <th>{lastClosed < 0 ? 'Budget' : 'Forecast'}</th>
                      {lastClosed >= 0 && <th>Budget</th>}
                    </tr>
                  </thead>
                  <tbody>
                    {sections.map((s, i) => (
                      <Fragment key={i}>
                        {s.title && <tr className="section"><td colSpan={lastClosed < 0 ? 14 : 15}>{s.title}</td></tr>}
                        {s.rows.map(r => {
                          const values = rolling(r)
                          return (
                            <tr key={r.label} className={r.total ? 'total' : undefined}>
                              <td className="name">{r.label}</td>
                              {values.map((n, j) => <td key={j} className={closed[j] ? 'actual' : undefined}>{plain(n)}</td>)}
                              <td><b>{plain(r.balance ? values[11] : sum(values))}</b></td>
                              {lastClosed >= 0 && <td>{plain(r.full)}</td>}
                            </tr>
                          )
                        })}
                      </Fragment>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          ) : (
          <table className="budget-table month">
            <thead>
              <tr>
                <th className="name">{BUDGET_YEAR}</th>
                <th>{MONTHS[sel]} budget</th><th>{MONTHS[sel]} actual</th><th>Better / (worse)</th>
                <th>YTD budget</th><th>YTD actual</th><th>Better / (worse)</th>
                <th>Full year</th>
              </tr>
            </thead>
            <tbody>
              {sections.map((s, i) => (
                <Fragment key={i}>
                  {s.title && <tr className="section"><td colSpan={8}>{s.title}</td></tr>}
                  {s.rows.map(r => {
                    const actual = r.actual[sel]
                    const seen = r.actual.slice(0, sel + 1).filter((n): n is number => n !== null)
                    const ytd = sum(r.budget.slice(0, sel + 1))
                    const ytdActual = seen.length ? sum(seen) : null
                    return (
                      <tr key={r.label} className={r.total ? 'total' : undefined}>
                        <td className="name">{r.label}</td>
                        <td>{cell(r.budget[sel])}</td>
                        <td>{cell(actual)}</td>
                        <Delta budget={r.budget[sel]} actual={r.noDelta ? null : actual} cost={r.cost} />
                        {r.balance ? <><td /><td /><td /></> : <>
                          <td>{cell(ytd)}</td>
                          <td>{cell(ytdActual)}</td>
                          <Delta budget={ytd} actual={r.noDelta ? null : ytdActual} cost={r.cost} />
                        </>}
                        <td>{cell(r.full)}</td>
                      </tr>
                    )
                  })}
                </Fragment>
              ))}
            </tbody>
          </table>
          )}

          {payees.length > 0 && (
            <div style={{ marginTop: 12 }}>
              <button className="btn" onClick={() => setShowPayees(s => !s)}>{showPayees ? 'Hide' : 'Review'} all payees ({payees.length})</button>
              {showPayees && <div style={{ marginTop: 8 }}>{payeeTable(payees)}</div>}
            </div>
          )}
        </>
      )}
    </div>
  )
}
