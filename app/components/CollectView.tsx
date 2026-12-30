'use client'

import { useMemo } from 'react'
import { Project, fmt, remainingBalance } from '../lib/data'
import { pendingInvoiceLines, compareClientWeek } from '../lib/collect'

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

function ageBadge(days: number | null) {
  if (days === null) return <span className="badge badge-notbilled">?</span>
  const cls = days > 30 ? 'badge-unpaid' : days > 14 ? 'badge-partial' : 'badge-invoiced'
  return <span className={`badge ${cls}`}>{days}d</span>
}

export function CollectView({ projects, onOpen }: { projects: Project[]; onOpen: (id: number) => void }) {
  const lines = useMemo(() => pendingInvoiceLines(projects).sort((a, b) =>
    monthToNum(a.project.month) - monthToNum(b.project.month) || compareClientWeek(a.project, b.project)), [projects])
  const awaiting = lines.reduce((s, l) => s + l.invoice.amt, 0)
  const over30 = lines.reduce((s, l) => s + ((l.days ?? 0) > 30 ? l.invoice.amt : 0), 0)
  const oldest = lines.length > 0 ? Math.max(...lines.map(l => l.days ?? 0)) : null

  return (
    <div style={{ padding: '1.5rem 0', display: 'flex', flexDirection: 'column', gap: '2rem' }}>
      <style>{`
        /* Fit the container (no horizontal scroll): text columns wrap, short numeric columns stay on one line. */
        .collect-table { min-width: 0; width: 100%; table-layout: auto; }
        .collect-table th, .collect-table td { padding: 6px 6px; }
        .collect-table td { white-space: normal; overflow: visible; text-overflow: clip; overflow-wrap: break-word; vertical-align: top; }
        .collect-table td.nw { white-space: nowrap; }
        .collect-table td.email { min-width: 130px; max-width: 160px; overflow-wrap: anywhere; }
        .collect-table td.desc { max-width: 110px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
        .collect-table .actions { display: flex; flex-direction: column; gap: 3px; align-items: stretch; }
      `}</style>
      <div className="metrics">
        <div className="metric"><div className="metric-label">Invoiced, awaiting payment</div><div className="metric-value amber">{fmt(awaiting)}</div></div>
        <div className="metric"><div className="metric-label">Invoices open</div><div className="metric-value">{lines.length}</div></div>
        <div className="metric"><div className="metric-label">Over 30 days</div><div className="metric-value" style={{ color: over30 > 0 ? 'var(--red)' : undefined }}>{fmt(over30)}</div></div>
        <div className="metric"><div className="metric-label">Oldest invoice</div><div className="metric-value">{oldest === null ? '—' : `${oldest}d`}</div></div>
      </div>

      <div>
        <div style={sectionLabel}>To collect — invoiced, awaiting payment (by month, then client and week)</div>
        {lines.length === 0
          ? <p style={{ fontSize: 12, color: 'var(--text3)' }}>Nothing awaiting payment.</p>
          : (
            <div className="table-wrap">
              <table className="collect-table">
                <thead>
                  <tr>
                    <th>Client</th>
                    <th>Month</th>
                    <th>Delivery</th>
                    <th style={{ whiteSpace: 'nowrap' }}>Sold by</th>
                    <th>Description</th>
                    <th>Contact</th>
                    <th>Email</th>
                    <th>Invoiced</th>
                    <th>Age</th>
                    <th style={{ whiteSpace: 'nowrap' }}>Amount</th>
                    <th>Billing thru</th>
                    <th style={{ whiteSpace: 'nowrap' }} title="What's still owed on the whole project">Balance</th>
                    <th></th>
                  </tr>
                </thead>
                <tbody>
                  {lines.map((l, i) => (
                    <tr key={`${l.project.id}-${i}`}>
                      <td style={{ fontWeight: 600 }}>{clientName(l.project)}</td>
                      <td className="nw">{l.project.month}</td>
                      <td>{l.project.delivery || '—'}</td>
                      <td className="nw">{l.project.soldBy || '—'}</td>
                      <td className="desc" title={l.project.description || ''}>{l.project.description || '—'}</td>
                      <td>{l.project.contact || '—'}</td>
                      <td className="email">{l.project.email ? <a href={`mailto:${l.project.email}`} style={{ color: 'var(--blue-text)' }}>{l.project.email}</a> : '—'}</td>
                      <td className="nw">{l.invoice.date}</td>
                      <td className="nw">{ageBadge(l.days)}</td>
                      <td className="amt nw" style={{ color: 'var(--amber)', fontWeight: 500 }}>{fmt(l.invoice.amt)}</td>
                      <td>{l.project.billingThru || '—'}</td>
                      <td className="amt nw">{fmt(remainingBalance(l.project))}</td>
                      <td className="nw">
                        <div className="actions">
                          {l.invoice.stripeInvoiceUrl && (
                            <a href={l.invoice.stripeInvoiceUrl} target="_blank" rel="noreferrer" className="btn" style={{ fontSize: 11, padding: '3px 8px', textDecoration: 'none', textAlign: 'center' }}>Stripe</a>
                          )}
                          <button className="btn" style={{ fontSize: 11, padding: '3px 8px' }} onClick={() => onOpen(l.project.id)}>Detail</button>
                        </div>
                      </td>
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
