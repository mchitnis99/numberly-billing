import Papa from 'papaparse'
import { Project, Invoice } from './data'
import { emptyInvoice, nextInvoiceSlot, deriveMonth, formatDateMDY } from './importShared'

export type StripePaymentTx = {
  chargeId: string
  invoiceId: string
  customerEmail: string
  description: string
  amount: number
  fee: number
  net: number
  paidAt: string // MM/DD/YYYY, matching invoice.paid convention
}

type RawRow = Record<string, string | undefined>

function parseAmt(s: string | undefined): number {
  if (!s) return 0
  return parseFloat(s.replace(/[$,]/g, '')) || 0
}

// Parses a Stripe "Payments" / "unified_payments" export. Only rows with Status "Paid" carry a
// charge id and an Invoice ID at all — everything else (requires_payment_method,
// requires_confirmation, canceled, …) is a payment that never went through, so those rows are
// dropped rather than surfaced as reviewable transactions.
export function parseStripePaymentsCSV(text: string): StripePaymentTx[] {
  const { data } = Papa.parse<RawRow>(text, { header: true, skipEmptyLines: true, transformHeader: h => h.trim() })

  const results: StripePaymentTx[] = []
  for (const row of data) {
    if ((row['Status'] || '').trim() !== 'Paid') continue
    const chargeId = (row['id'] || '').trim()
    const invoiceId = (row['Invoice ID'] || '').trim()
    if (!chargeId || !invoiceId) continue
    const amount = parseAmt(row['Amount'])
    const fee = parseAmt(row['Fee']) + parseAmt(row['Taxes On Fee'])
    results.push({
      chargeId,
      invoiceId,
      customerEmail: (row['Customer Email'] || '').trim(),
      description: (row['Description'] || '').trim(),
      amount,
      fee,
      net: amount - fee,
      paidAt: formatDateMDY((row['Created date (UTC)'] || '').trim()),
    })
  }
  return results
}

// Builds a shell project for a payment whose Stripe Invoice ID matches nothing on file and whose
// customer email doesn't match any existing project either — a genuinely new/unbilled client
// showing up in the payments export rather than the normal case of recording payment against an
// already-recorded invoice.
export function buildShellProject(tx: StripePaymentTx): Project {
  const month = deriveMonth(tx.paidAt)
  return {
    id: 0,
    newrep: 'New',
    month,
    channel: 'Stripe',
    delivery: 'FM',
    startup: tx.customerEmail,
    modelDesc: '',
    soldBy: '',
    alloc: { J: 0, M: 0, N: 0, A: 0, G: 0, S: 0 },
    description: '',
    upworkName: '',
    country: 'US',
    contact: '',
    email: tx.customerEmail,
    date: tx.paidAt,
    amount: tx.amount,
    billingThru: 'Stripe',
    invoicingValue: '',
    billingDetails: '',
    readyForBilling: false,
    badDebt: false,
    done: false,
    importedBalance: 0,
    importedData: false,
    notes: '',
    invoices: [{
      ...emptyInvoice(), amt: tx.amount, stripeFee: tx.fee, net: tx.net,
      paid: tx.paidAt, isPaid: true, stripeInvoiceId: tx.invoiceId,
    }],
    stripeInvoiceId: '',
    stripeInvoiceUrl: '',
    invoicedAt: '',
  }
}

export type RowStatus = 'Matched' | 'Ambiguous' | 'Unmatched' | 'New project' | 'Already recorded'

export type ReviewRow = {
  key: string
  tx: StripePaymentTx
  status: RowStatus
  candidates: Project[]
  projectId: number | null
  slot: number | null
  groupKey: string | null // set for 'New project' rows — groups same client+month payments into one shell
}

// Finds the invoice already tagged with this Stripe Invoice ID, searching each project's *working*
// (possibly already-touched-in-this-batch) invoice list rather than the original prop, so a second
// row in the same CSV targeting the same invoice sees the first row's tentative claim.
function findByStripeInvoiceId(projects: Project[], getWorking: (p: Project) => Invoice[], invoiceId: string): { project: Project; slot: number } | null {
  for (const p of projects) {
    const working = getWorking(p)
    const idx = working.findIndex(inv => (inv.stripeInvoiceId || '') === invoiceId)
    if (idx !== -1) return { project: p, slot: idx }
  }
  return null
}

// A slot is presumed to represent the *same* invoice as an incoming payment when its amount
// matches and it has no Stripe Invoice ID yet — regardless of whether it's already marked paid.
// Untagged-but-already-paid is the common case for an invoice that was recorded (and paid) through
// some other path before this importer could tag it; treating that as "no match" creates a second,
// duplicate paid invoice instead of just backfilling the missing fee/net/Stripe ID onto the real
// one. Exported for the manual "pick a project" override in the review UI to use too.
export function findLikelySameInvoiceSlot(invoices: Invoice[], amount: number): number {
  return invoices.findIndex(inv => !inv.stripeInvoiceId && inv.amt > 0 && Math.abs(inv.amt - amount) <= 1)
}

// Builds review rows for the whole parsed batch in one pass.
//
// Matching priority mirrors how these payments actually relate to the app's data: invoices are
// "already recorded" (entered manually or via "Create Stripe Invoice") before this importer ever
// runs, so a payment's job is to be *matched to* an existing invoice and marked paid — not to
// create or resize one.
//   1. Exact Stripe Invoice ID match against any invoice on file. If that invoice is already
//      marked paid, the payment was already recorded (safe to re-run over an overlapping export).
//   2. Same customer email, any month (an invoice can be booked one month and paid the next) —
//      narrowed to the one candidate project with an unpaid invoice slot whose amount is within $1
//      of the payment, when that narrows to exactly one. Multiple equally-plausible candidates are
//      left 'Ambiguous' for manual selection rather than guessed.
//   3. No match at all: offered as a 'New project' shell (or 'Unmatched' with no email to group by).
export function buildStripePaymentReviewRows(transactions: StripePaymentTx[], projects: Project[]): ReviewRow[] {
  const workingInvoices = new Map<number, Invoice[]>()
  const getWorking = (project: Project): Invoice[] => {
    if (!workingInvoices.has(project.id)) workingInvoices.set(project.id, project.invoices.map(inv => ({ ...inv })))
    return workingInvoices.get(project.id)!
  }

  return transactions.map(tx => {
    const byInvoiceId = findByStripeInvoiceId(projects, getWorking, tx.invoiceId)
    if (byInvoiceId) {
      const { project, slot } = byInvoiceId
      const working = getWorking(project)
      if (working[slot].isPaid) {
        return { key: tx.chargeId, tx, status: 'Already recorded' as RowStatus, candidates: [], projectId: null, slot: null, groupKey: null }
      }
      working[slot] = { ...working[slot], isPaid: true }
      return { key: tx.chargeId, tx, status: 'Matched' as RowStatus, candidates: [project], projectId: project.id, slot, groupKey: null }
    }

    const email = tx.customerEmail.trim().toLowerCase()
    const emailCandidates = email ? projects.filter(p => (p.email || '').trim().toLowerCase() === email) : []

    if (emailCandidates.length > 0) {
      const awaitingCandidates = emailCandidates.filter(p => findLikelySameInvoiceSlot(getWorking(p), tx.amount) !== -1)
      if (awaitingCandidates.length === 1) {
        const project = awaitingCandidates[0]
        const working = getWorking(project)
        const slot = findLikelySameInvoiceSlot(working, tx.amount)
        working[slot] = { ...working[slot], isPaid: true }
        return { key: tx.chargeId, tx, status: 'Matched' as RowStatus, candidates: [project], projectId: project.id, slot, groupKey: null }
      }
      if (emailCandidates.length === 1) {
        const project = emailCandidates[0]
        const working = getWorking(project)
        const slot = nextInvoiceSlot(working, tx.amount)
        while (working.length <= slot) working.push(emptyInvoice())
        working[slot] = { ...working[slot], amt: tx.amount, paid: 'pending' }
        return { key: tx.chargeId, tx, status: 'Matched' as RowStatus, candidates: [project], projectId: project.id, slot, groupKey: null }
      }
      const candidates = awaitingCandidates.length > 0 ? awaitingCandidates : emailCandidates
      return { key: tx.chargeId, tx, status: 'Ambiguous' as RowStatus, candidates, projectId: null, slot: null, groupKey: null }
    }

    if (email) {
      const month = deriveMonth(tx.paidAt)
      return { key: tx.chargeId, tx, status: 'New project' as RowStatus, candidates: [], projectId: null, slot: null, groupKey: email + '|' + month }
    }
    return { key: tx.chargeId, tx, status: 'Unmatched' as RowStatus, candidates: [], projectId: null, slot: null, groupKey: null }
  })
}
