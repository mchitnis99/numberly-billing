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

const MONTHS = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec']

// Position of a project's work week within its month, for ordering weekly billing. Reads a range such
// as "11/9-11/15/26" from the description, falling back to the first invoice date; 9999 if neither.
export function weekOrder(p: Project): number {
  const range = (p.description || '').match(/(\d{1,2})\/(\d{1,2})\s*[-–]\s*\d{1,2}\/\d{1,2}/)
  let month: number, day: number
  if (range) {
    month = +range[1]; day = +range[2]
  } else {
    const d = parseInvoiceDate(p.invoices.find(i => i.date)?.date || '')
    if (!d) return 9999
    month = d.getMonth() + 1; day = d.getDate()
  }
  // A week starting in late December but billed under January sorts before January's weeks.
  const projectMonth = MONTHS.indexOf(p.month.trim().slice(0, 3)) + 1
  if (projectMonth > 0 && month - projectMonth > 6) month -= 12
  return month * 100 + day
}

// Client name (first line only), then week: used to order projects that share a month.
export function compareClientWeek(a: Project, b: Project): number {
  const name = (p: Project) => (p.startup || '').split('\n')[0].trim()
  return name(a).localeCompare(name(b), undefined, { sensitivity: 'base' }) || weekOrder(a) - weekOrder(b)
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
