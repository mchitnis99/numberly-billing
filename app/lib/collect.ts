import { Project, Invoice, remainingBalance } from './data'

export type PendingLine = {
  project: Project
  invoice: Invoice
  days: number | null // whole days since the invoice date; null if the date can't be parsed
}

export type NotYetInvoiced = { project: Project; amount: number }

// Invoice dates are stored as free text and come in several shapes (MM/DD/YYYY, MM/DD/YY, ISO).
export function parseInvoiceDate(raw: string): Date | null {
  const s = (raw || '').trim()
  if (!s) return null
  const iso = s.match(/^(\d{4})-(\d{2})-(\d{2})/)
  if (iso) return new Date(+iso[1], +iso[2] - 1, +iso[3])
  const mdy = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{2,4})$/)
  if (mdy) {
    const yr = +mdy[3]
    return new Date(yr < 100 ? 2000 + yr : yr, +mdy[1] - 1, +mdy[2])
  }
  const d = new Date(s)
  return isNaN(d.getTime()) ? null : d
}

function isSentAndUnpaid(inv: Invoice | undefined): inv is Invoice {
  return !!inv && inv.amt > 0 && !inv.paid && !!(inv.date || '').trim()
}

// Invoices that have been sent but not yet paid — the chase list, oldest first. No due dates are
// recorded anywhere, so age is measured from the invoice date.
export function pendingInvoiceLines(projects: Project[], today: Date = new Date()): PendingLine[] {
  const lines: PendingLine[] = []
  for (const project of projects) {
    if (project.badDebt) continue
    for (const invoice of project.invoices) {
      if (!isSentAndUnpaid(invoice)) continue
      const d = parseInvoiceDate(invoice.date)
      const days = d ? Math.max(0, Math.floor((today.getTime() - d.getTime()) / 86400000)) : null
      lines.push({ project, invoice, days })
    }
  }
  return lines.sort((a, b) => (b.days ?? -1) - (a.days ?? -1))
}

// Money still owed on a project that hasn't been invoiced yet: the remaining balance minus whatever
// part of it is already sitting on a sent-but-unpaid invoice.
export function notYetInvoiced(projects: Project[]): NotYetInvoiced[] {
  const rows: NotYetInvoiced[] = []
  for (const project of projects) {
    if (project.badDebt) continue
    const invoicedUnpaid = project.invoices.reduce((s, inv) => s + (isSentAndUnpaid(inv) ? inv.amt : 0), 0)
    const amount = remainingBalance(project) - invoicedUnpaid
    if (amount > 0.5) rows.push({ project, amount })
  }
  return rows
}
