'use client'

import { Dispatch, SetStateAction, useRef, useState } from 'react'
import { Project, fmt, fetchProjects, insertProject, upsertProject } from '../lib/data'
import { emptyInvoice, nextInvoiceSlot } from '../lib/importShared'
import {
  parseStripePaymentsCSV, buildStripePaymentReviewRows, buildShellProject, findLikelySameInvoiceSlot,
  ReviewRow, RowStatus,
} from '../lib/stripeImport'

type RowState = ReviewRow & {
  included: boolean; applied: boolean
  // Preserved so a manually-picked project can be cleared back to the auto-detected state.
  originalStatus: RowStatus; originalGroupKey: string | null
}

const statusBadgeClass: Record<RowStatus, string> = {
  Matched: 'badge-paid',
  'New project': 'badge-new',
  Ambiguous: 'badge-partial',
  Unmatched: 'badge-unpaid',
  'Already recorded': '',
}

function displayBadge(r: RowState): { label: string; cls: string; style?: React.CSSProperties } {
  if (r.applied) return { label: 'Applied', cls: 'badge-paid' }
  if (r.status === 'Already recorded') return { label: 'Already recorded', cls: '', style: { background: 'var(--surface2)', color: 'var(--text3)' } }
  return { label: r.status, cls: statusBadgeClass[r.status] }
}

function ordinal(n: number): string {
  return ['1st', '2nd', '3rd'][n] || `${n + 1}th`
}

export function ImportStripeView({ projects, setProjects }: {
  projects: Project[]
  setProjects: Dispatch<SetStateAction<Project[]>>
}) {
  const fileRef = useRef<HTMLInputElement>(null)
  const [rows, setRows] = useState<RowState[]>([])
  const [parseError, setParseError] = useState('')
  const [summary, setSummary] = useState<{ count: number; projectNames: string[] } | null>(null)
  const [applying, setApplying] = useState(false)

  function handleFile(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]
    if (!file) return
    setSummary(null)
    setParseError('')
    const reader = new FileReader()
    reader.onload = async (ev) => {
      const text = ev.target?.result as string
      const transactions = parseStripePaymentsCSV(text)
      if (transactions.length === 0) {
        setParseError('No paid transactions found in this file.')
        setRows([])
        return
      }
      // Re-fetch rather than trust the `projects` prop: if this is a second import run back-to-back,
      // React may not have re-rendered with the previous import's saved changes yet, and matching
      // against stale data can silently double-count already-recorded payments.
      let latest: Project[]
      try {
        latest = await fetchProjects()
        setProjects(latest)
      } catch (err) {
        console.error('Failed to refresh projects before building Stripe review rows', err)
        latest = projects
      }
      const built = buildStripePaymentReviewRows(transactions, latest)
      setRows(built.map(r => ({
        ...r,
        included: r.status === 'Matched' || r.status === 'New project',
        applied: false,
        originalStatus: r.status,
        originalGroupKey: r.groupKey,
      })))
    }
    reader.readAsText(file)
    if (fileRef.current) fileRef.current.value = ''
  }

  function updateRow(key: string, patch: Partial<RowState>) {
    setRows(prev => prev.map(r => r.key === key ? { ...r, ...patch } : r))
  }

  // Lets the user manually redirect a row to any existing project/slot — needed when the payment's
  // Stripe Invoice ID and email don't line up with what's on file (e.g. the invoice was recorded
  // before its Stripe Invoice ID was known). Clearing the selection restores the auto-detected state.
  function selectProject(key: string, projectId: number | null) {
    setRows(prev => prev.map(r => {
      if (r.key !== key) return r
      if (projectId === null) {
        return { ...r, projectId: null, slot: null, status: r.originalStatus, groupKey: r.originalGroupKey }
      }
      const project = projects.find(p => p.id === projectId)
      // Prefer a slot that's very likely the same invoice under a different (or missing) Stripe
      // ID — matching amount, not yet tagged — over creating a new one, which would duplicate an
      // invoice that's already recorded (and possibly already paid) elsewhere on the project.
      const slot = project ? (() => {
        const likely = findLikelySameInvoiceSlot(project.invoices, r.tx.amount)
        return likely !== -1 ? likely : nextInvoiceSlot(project.invoices, r.tx.amount)
      })() : null
      return { ...r, status: 'Matched', groupKey: null, projectId, slot }
    }))
  }

  async function applySelected() {
    const toApply = rows.filter(r => r.included && !r.applied)
    if (toApply.length === 0) return
    setApplying(true)

    let latestProjects = projects
    try {
      latestProjects = await fetchProjects()
    } catch (err) {
      console.error('Failed to refresh projects before applying Stripe import', err)
    }
    const workingProjects = new Map<number, Project>(latestProjects.map(p => [p.id, p]))
    const newlyCreatedByGroup = new Map<string, number>()
    const createdProjects: Project[] = []
    const existingTouchedIds = new Set<number>()
    const touchedNames = new Map<number, string>()
    const appliedKeys = new Set<string>()

    for (const r of toApply) {
      if (r.status === 'New project' && r.groupKey) {
        const existingId = newlyCreatedByGroup.get(r.groupKey)
        if (existingId !== undefined) {
          const current = workingProjects.get(existingId)!
          const invs = [...current.invoices, {
            ...emptyInvoice(), amt: r.tx.amount, stripeFee: r.tx.fee, net: r.tx.net,
            paid: r.tx.paidAt, isPaid: true, stripeInvoiceId: r.tx.invoiceId,
          }]
          const updated: Project = { ...current, amount: current.amount + r.tx.amount, invoices: invs }
          workingProjects.set(existingId, updated)
          existingTouchedIds.add(existingId)
          touchedNames.set(existingId, updated.startup)
          appliedKeys.add(r.key)
        } else {
          try {
            const created = await insertProject(buildShellProject(r.tx))
            newlyCreatedByGroup.set(r.groupKey, created.id)
            workingProjects.set(created.id, created)
            createdProjects.push(created)
            touchedNames.set(created.id, created.startup)
            appliedKeys.add(r.key)
          } catch (err) {
            console.error('Failed to create project from Stripe import', err)
          }
        }
      } else if (r.projectId !== null && r.slot !== null) {
        // Recording a payment against an already-recorded invoice: fill in the payment fields
        // only. `amt`/`num`/`date`/`due` were entered when the invoice itself was recorded, so
        // they're preserved rather than overwritten — and Booked Amount is untouched, since this
        // invoice was already counted when it was booked, not just now that it's paid.
        const current = workingProjects.get(r.projectId)
        if (!current) continue
        const invs = [...current.invoices]
        while (invs.length <= r.slot) invs.push(emptyInvoice())
        const existing = invs[r.slot]
        invs[r.slot] = {
          ...existing,
          amt: existing.amt || r.tx.amount,
          stripeFee: r.tx.fee,
          net: r.tx.net,
          paid: r.tx.paidAt,
          isPaid: true,
          stripeInvoiceId: existing.stripeInvoiceId || r.tx.invoiceId,
        }
        const updated: Project = { ...current, invoices: invs }
        workingProjects.set(r.projectId, updated)
        existingTouchedIds.add(r.projectId)
        touchedNames.set(r.projectId, updated.startup)
        appliedKeys.add(r.key)
      }
    }

    try {
      await Promise.all([...existingTouchedIds].map(id => upsertProject(workingProjects.get(id)!)))
    } catch (err) {
      console.error('Failed to save one or more projects updated from Stripe import', err)
    }

    const byId = new Map(latestProjects.map(p => [p.id, p]))
    existingTouchedIds.forEach(id => { if (workingProjects.has(id)) byId.set(id, workingProjects.get(id)!) })
    createdProjects.forEach(p => byId.set(p.id, p))
    setProjects([...byId.values()].sort((a, b) => a.id - b.id))

    setRows(prev => prev.map(r => appliedKeys.has(r.key) ? { ...r, applied: true, included: false } : r))
    setSummary({ count: appliedKeys.size, projectNames: [...new Set(touchedNames.values())] })
    setApplying(false)
  }

  const selectedCount = rows.filter(r => r.included && !r.applied).length

  return (
    <div style={{ padding: '1.5rem 0', display: 'flex', flexDirection: 'column', gap: '1.25rem' }}>
      <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
        <input ref={fileRef} type="file" accept=".csv" onChange={handleFile} style={{ fontSize: 12 }} />
        {rows.length > 0 && (
          <button className="btn btn-primary" disabled={selectedCount === 0 || applying} onClick={applySelected}>
            {applying ? 'Applying…' : `Apply Selected (${selectedCount})`}
          </button>
        )}
      </div>

      {parseError && <div style={{ fontSize: 12, color: 'var(--red)' }}>{parseError}</div>}

      {summary && (
        <div style={{ fontSize: 12, color: 'var(--green)' }}>
          {summary.count} payment{summary.count !== 1 ? 's' : ''} recorded
          {summary.projectNames.length > 0 && <> — {summary.projectNames.join(', ')}</>}
        </div>
      )}

      {rows.length > 0 && (
        <div className="table-wrap">
          <table style={{ minWidth: 1150, tableLayout: 'auto' }}>
            <thead>
              <tr>
                <th></th>
                <th>Date</th>
                <th>Customer Email</th>
                <th>Description</th>
                <th>Amount</th>
                <th>Fee</th>
                <th>Net</th>
                <th>Matched Project</th>
                <th>Invoice Slot</th>
                <th>Status</th>
              </tr>
            </thead>
            <tbody>
              {rows.map(r => {
                const isRecorded = r.status === 'Already recorded'
                const willCreateNew = r.projectId === null && r.groupKey !== null
                const projectOptions = r.candidates.length > 1 ? r.candidates : projects
                const selectedProject = r.projectId !== null ? projects.find(p => p.id === r.projectId) : undefined
                const slotChoices = Array.from({ length: Math.max(3, selectedProject?.invoices.length ?? 0, (r.slot ?? 0) + 1) }, (_, i) => i)
                const badge = displayBadge(r)
                return (
                  <tr key={r.key} style={isRecorded ? { opacity: 0.55 } : undefined}>
                    <td style={{ textAlign: 'center' }}>
                      <input type="checkbox" checked={r.included} disabled={r.applied || isRecorded}
                        onChange={e => updateRow(r.key, { included: e.target.checked })}
                        style={{ cursor: 'pointer' }} />
                    </td>
                    <td>{r.tx.paidAt}</td>
                    <td>{r.tx.customerEmail}</td>
                    <td style={{ color: 'var(--text2)' }}>{r.tx.description}</td>
                    <td className="amt">{fmt(r.tx.amount)}</td>
                    <td className="amt">{fmt(r.tx.fee)}</td>
                    <td className="amt">{fmt(r.tx.net)}</td>
                    <td>
                      {isRecorded ? (
                        <span style={{ color: 'var(--text3)' }}>—</span>
                      ) : (
                        <select className="cell-input" value={r.projectId ?? ''} disabled={r.applied}
                          onChange={e => selectProject(r.key, e.target.value ? +e.target.value : null)}>
                          <option value="">{willCreateNew ? `+ New — ${r.tx.customerEmail}` : '— select —'}</option>
                          {[...projectOptions].sort((a, b) => a.startup.localeCompare(b.startup)).map(p => (
                            <option key={p.id} value={p.id}>{p.startup} ({p.month}){p.email ? ` — ${p.email}` : ''}</option>
                          ))}
                        </select>
                      )}
                    </td>
                    <td>
                      {isRecorded ? (
                        <span style={{ color: 'var(--text3)' }}>—</span>
                      ) : willCreateNew ? (
                        <span style={{ color: 'var(--text2)', fontStyle: 'italic' }}>new</span>
                      ) : (
                        <select className="cell-input" value={r.slot ?? ''} disabled={r.applied}
                          onChange={e => updateRow(r.key, { slot: e.target.value ? +e.target.value : null })}>
                          <option value="">— select —</option>
                          {slotChoices.map(i => <option key={i} value={i}>{ordinal(i)}</option>)}
                        </select>
                      )}
                    </td>
                    <td>
                      <span className={`badge ${badge.cls}`} style={badge.style}>{badge.label}</span>
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  )
}
