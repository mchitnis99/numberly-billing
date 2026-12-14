'use client'

import { useMemo } from 'react'
import { Project, fmt } from '../lib/data'
import { pendingInvoiceLines, notYetInvoiced } from '../lib/collect'

const MONTH_ORDER = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec']

function monthToNum(m: string): number {
  const match = m.replace(/,/g, '').trim().match(/^([A-Za-z]+)[\s-](\d{2,4})$/)
  if (!match) return 0
  const yr = parseInt(match[2])
  return (yr < 100 ? 2000 + yr : yr) * 100 + MONTH_ORDER.indexOf(match[1])
}

const sectionLabel: React.CSSProperties = {
  fontSize: 10, fontWeight: 600, color: 'var(--text2)',
  textTransform: 'uppercase', letterSpacing: '0.07em', marginBottom: '0.75rem',
}

function clientName(p: Project) {
  return (p.startup || '').split('\n')[0].trim() || 'Untitled'
}

// Blank "Sold by" sorts last.
function soldByKey(p: Project) {
  return (p.soldBy || '').trim().toUpperCase() || '\uffff'
}

function ageBadge(days: number | null) {
  if (days === null) return <span className="badge badge-notbilled">?</span>
  const cls = days > 30 ? 'badge-unpaid' : days > 14 ? 'badge-partial' : 'badge-invoiced'
  return <span className={`badge ${cls}`}>{days}d</span>
}

export function CollectView({ projects, onOpen }: { projects: Project[]; onOpen: (id: number) => void }) {
  const lines = useMemo(() => pendingInvoiceLines(projects), [projects])
  const uninvoiced = useMemo(
    () => notYetInvoiced(projects).sort((a, b) =>
      monthToNum(b.project.month) - monthToNum(a.project.month) ||
      soldByKey(a.project).localeCompare(soldByKey(b.project)) ||
      clientName(a.project).localeCompare(clientName(b.project), undefined, { sensitivity: 'base' })),
    [projects],
  )

  const awaiting = lines.reduce((s, l) => s + l.invoice.amt, 0)
  const over30 = lines.reduce((s, l) => s + ((l.days ?? 0) > 30 ? l.invoice.amt : 0), 0)
  const oldest = lines.length > 0 ? lines[0].days : null
  const toInvoice = uninvoiced.reduce((s, r) => s + r.amount, 0)

  return (
    <div style={{ padding: '1.5rem 0', display: 'flex', flexDirection: 'column', gap: '2rem' }}>
      <div className="metrics">
        <div className="metric"><div className="metric-label">Invoiced, awaiting payment</div><div className="metric-value amber">{fmt(awaiting)}</div></div>
        <div className="metric"><div className="metric-label">Invoices open</div><div className="metric-value">{lines.length}</div></div>
        <div className="metric"><div className="metric-label">Over 30 days</div><div className="metric-value" style={{ color: over30 > 0 ? 'var(--red)' : undefined }}>{fmt(over30)}</div></div>
        <div className="metric"><div className="metric-label">Oldest invoice</div><div className="metric-value">{oldest === null ? '—' : `${oldest}d`}</div></div>
        <div className="metric"><div className="metric-label">Booked, not yet invoiced</div><div className="metric-value">{fmt(toInvoice)}</div></div>
      </div>

      <div>
        <div style={sectionLabel}>Chase list — invoiced, awaiting payment (oldest first)</div>
        {lines.length === 0
          ? <p style={{ fontSize: 12, color: 'var(--text3)' }}>Nothing awaiting payment.</p>
          : (
            <div className="table-wrap">
              <table style={{ minWidth: 'auto', tableLayout: 'auto' }}>
                <thead>
                  <tr>
                    <th>Client</th>
                    <th>Contact</th>
                    <th>Email</th>
                    <th>Invoiced</th>
                    <th>Age</th>
                    <th>Amount</th>
                    <th>Billing thru</th>
                    <th></th>
                  </tr>
                </thead>
                <tbody>
                  {lines.map((l, i) => (
                    <tr key={`${l.project.id}-${i}`}>
                      <td style={{ fontWeight: 600 }}>{clientName(l.project)}</td>
                      <td>{l.project.contact || '—'}</td>
                      <td>{l.project.email ? <a href={`mailto:${l.project.email}`} style={{ color: 'var(--blue-text)' }}>{l.project.email}</a> : '—'}</td>
                      <td>{l.invoice.date}</td>
                      <td>{ageBadge(l.days)}</td>
                      <td className="amt" style={{ color: 'var(--amber)', fontWeight: 500 }}>{fmt(l.invoice.amt)}</td>
                      <td>{l.project.billingThru || '—'}</td>
                      <td style={{ whiteSpace: 'nowrap' }}>
                        {l.invoice.stripeInvoiceUrl && (
                          <a href={l.invoice.stripeInvoiceUrl} target="_blank" rel="noreferrer" className="btn" style={{ fontSize: 11, padding: '3px 8px', marginRight: 6, textDecoration: 'none' }}>Stripe</a>
                        )}
                        <button className="btn" style={{ fontSize: 11, padding: '3px 8px' }} onClick={() => onOpen(l.project.id)}>Detail</button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
      </div>

      <div>
        <div style={sectionLabel}>Booked, not yet invoiced (newest month first, then Sold by, then client)</div>
        {uninvoiced.length === 0
          ? <p style={{ fontSize: 12, color: 'var(--text3)' }}>Everything booked has been invoiced.</p>
          : (
            <div className="table-wrap">
              <table style={{ minWidth: 'auto', tableLayout: 'auto' }}>
                <thead>
                  <tr>
                    <th>Client</th>
                    <th>Month</th>
                    <th>Sold by</th>
                    <th>Contact</th>
                    <th>Billing thru</th>
                    <th>Status</th>
                    <th>To invoice</th>
                    <th></th>
                  </tr>
                </thead>
                <tbody>
                  {uninvoiced.map(r => (
                    <tr key={r.project.id}>
                      <td style={{ fontWeight: 600 }}>{clientName(r.project)}</td>
                      <td>{r.project.month}</td>
                      <td>{r.project.soldBy || '—'}</td>
                      <td>{r.project.contact || '—'}</td>
                      <td>{r.project.billingThru || '—'}</td>
                      <td>
                        {r.project.readyForBilling
                          ? <span className="badge badge-ready">Ready for Billing</span>
                          : <span className="badge badge-notbilled">Not Yet Billed</span>}
                      </td>
                      <td className="amt">{fmt(r.amount)}</td>
                      <td><button className="btn" style={{ fontSize: 11, padding: '3px 8px' }} onClick={() => onOpen(r.project.id)}>Detail</button></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
      </div>
    </div>
  )
}
