import { Invoice } from './data'

const MONTH_ORDER = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

export function emptyInvoice(): Invoice {
  return { num: '', date: '', amt: 0, due: '', paid: '', net: 0, uwFee: 0, stripeFee: 0, isPaid: false }
}

// Finds the invoice slot awaiting this payment: first empty slot, or a slot whose amount roughly
// matches (within $1) and hasn't been marked paid yet. If none fits, expands past the end rather
// than dropping the payment — the caller is responsible for actually pushing the new slot.
export function nextInvoiceSlot(invoices: Invoice[], grossAmount: number): number {
  const emptyIdx = invoices.findIndex(inv => !inv || !inv.amt)
  if (emptyIdx !== -1) return emptyIdx
  const awaitingIdx = invoices.findIndex(inv => inv && !inv.paid && Math.abs(inv.amt - grossAmount) <= 1)
  if (awaitingIdx !== -1) return awaitingIdx
  return invoices.length
}

// An invoice's `num` field is normally a single transaction/invoice number, but an accumulating
// invoice (see `accumulateInvoice`) stores every transaction ID it has folded in as a comma list.
// This splits either shape back into its component IDs.
export function invoiceNumIds(numField: string | undefined): string[] {
  return (numField || '').split(',').map(s => s.trim()).filter(Boolean)
}

// Folds one transaction into a running-total invoice slot instead of allocating a new slot per
// payment — used for recurring/hourly Upwork clients where "individual invoices don't matter, just
// the total billed and the fee paid to Upwork" (weekly timesheets shouldn't each need their own
// invoice slot, and the Detail view only has room for 3 anyway). No-ops if this exact transaction
// was already folded in, so it's safe to call redundantly.
//
// A slot that's already paid, untagged (no transaction ID recorded yet), and already close to
// this transaction's amount is treated as *this same transaction* recorded some other way (a
// legacy bulk-import placeholder, a manual entry) — tagged with the ID rather than added to,
// since adding would double it. This is the same class of bug fixed for the Stripe importer's
// findLikelySameInvoiceSlot: without it, a real transaction landing on top of an untagged
// placeholder for the same amount silently doubles the invoice instead of just identifying it.
export function accumulateInvoice(existing: Invoice, tx: { amt: number; fee: number; net: number; paid: string; txId: string }): Invoice {
  const existingIds = invoiceNumIds(existing.num)
  if (existingIds.includes(tx.txId)) return existing
  const looksLikeSameInvoice = existingIds.length === 0 && existing.isPaid && Math.abs((existing.amt || 0) - tx.amt) <= 1
  if (looksLikeSameInvoice) {
    return { ...existing, num: tx.txId, paid: tx.paid, isPaid: true }
  }
  return {
    ...existing,
    amt: (existing.amt || 0) + tx.amt,
    uwFee: (existing.uwFee || 0) + tx.fee,
    net: (existing.net || 0) + tx.net,
    num: [...existingIds, tx.txId].join(','),
    paid: tx.paid,
    isPaid: true,
  }
}

// Normalizes a raw CSV/API date into the app's existing MM/DD/YYYY invoice-date format.
export function formatDateMDY(raw: string): string {
  const s = raw.trim()
  if (!s) return ''
  const iso = s.match(/^(\d{4})-(\d{2})-(\d{2})/)
  if (iso) return `${iso[2]}/${iso[3]}/${iso[1]}`
  const mdy = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/)
  if (mdy) return `${mdy[1].padStart(2, '0')}/${mdy[2].padStart(2, '0')}/${mdy[3]}`
  const d = new Date(s)
  if (!isNaN(d.getTime())) {
    return `${String(d.getMonth() + 1).padStart(2, '0')}/${String(d.getDate()).padStart(2, '0')}/${d.getFullYear()}`
  }
  return s
}

// Derives a "Mon YYYY" month string from a raw date, matching project.month's format.
export function deriveMonth(raw: string): string {
  const s = raw.trim()
  if (!s) return ''
  const iso = s.match(/^(\d{4})-(\d{2})-(\d{2})/)
  if (iso) return MONTH_ORDER[parseInt(iso[2], 10) - 1] + ' ' + iso[1]
  const mdy = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/)
  if (mdy) return MONTH_ORDER[parseInt(mdy[1], 10) - 1] + ' ' + mdy[3]
  const d = new Date(s)
  if (!isNaN(d.getTime())) return MONTH_ORDER[d.getMonth()] + ' ' + d.getFullYear()
  return ''
}

// Plain Levenshtein edit distance (single-row DP, O(n*m) time / O(n) space).
function levenshtein(a: string, b: string): number {
  const m = a.length, n = b.length
  if (m === 0) return n
  if (n === 0) return m
  const dp = new Array(n + 1)
  for (let j = 0; j <= n; j++) dp[j] = j
  for (let i = 1; i <= m; i++) {
    let prevDiag = dp[0]
    dp[0] = i
    for (let j = 1; j <= n; j++) {
      const temp = dp[j]
      dp[j] = a[i - 1] === b[j - 1] ? prevDiag : 1 + Math.min(prevDiag, dp[j], dp[j - 1])
      prevDiag = temp
    }
  }
  return dp[n]
}

export function normalizeForMatch(s: string): string {
  return s.toLowerCase().trim().replace(/[^\w\s]/g, '').replace(/\s+/g, ' ').trim()
}

// Similarity in [0, 1]: 1 = identical after normalizing, 0 = completely different / either side empty.
//
// Plain edit-distance badly underscores cases like "CounselFi" vs "Tamara Brenes, CounselFi" —
// the same client, but Upwork's CSV export sometimes gives just the company name while the app
// has "Contact Name, Company" on file (or vice versa). A short string fully contained in a longer
// one is treated as a strong match instead of falling through on edit distance alone.
function nameSimilarity(a: string, b: string): number {
  const na = normalizeForMatch(a)
  const nb = normalizeForMatch(b)
  if (!na || !nb) return 0
  if (na === nb) return 1
  const [shorter, longer] = na.length <= nb.length ? [na, nb] : [nb, na]
  if (shorter.length >= 4 && longer.includes(shorter)) return 0.95
  const maxLen = Math.max(na.length, nb.length)
  return 1 - levenshtein(na, nb) / maxLen
}

export const FUZZY_MATCH_THRESHOLD = 0.8

export type FuzzySuggestion = { name: string; score: number }

// Best fuzzy match for `name` among `candidateNames`, above `threshold`. This is only called for
// rows that didn't already resolve to a same-period match, so an exact-name hit here always means
// the same client exists under a different key (e.g. a different month) — still worth surfacing as
// a suggestion, since the default of silently creating a new project is usually not what's wanted.
export function suggestNameMatch(name: string, candidateNames: string[], threshold: number = FUZZY_MATCH_THRESHOLD): FuzzySuggestion | null {
  let best: FuzzySuggestion | null = null
  for (const candidate of candidateNames) {
    const score = nameSimilarity(name, candidate)
    if (!best || score > best.score) best = { name: candidate, score }
  }
  return best && best.score >= threshold ? best : null
}
