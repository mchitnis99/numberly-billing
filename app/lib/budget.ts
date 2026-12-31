// Budget vs actual. The budget is the "Budget 2027" tab of the Google Sheet, uploaded as CSV.
// Actuals: cash in and out from a Mercury CSV export; revenue by service from paid invoices.
import Papa from 'papaparse'
import { supabase } from './supabase'
import { Project } from './data'

export const BUDGET_YEAR = 2027
export const MONTHS = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec']

export type BudgetLine = { label: string; months: number[]; total: number }
export type Budget = {
  services: BudgetLine[]
  platform: { upwork: BudgetLine; stripe: BudgetLine; bank: BudgetLine }
  totalRevenue: BudgetLine
  upworkFees: BudgetLine
  stripeFees: BudgetLine
  opex: BudgetLine[]
  openingCash: number
  endingCash: BudgetLine
  priorRevenue: number                 // last year's actual revenue, from the budget tab
  priorMonthlyRevenue: number[] | null // the same by month, from the sheet's actuals tab
  uploadedAt: string
}
export type Txn = { d: string; p: string; a: number }  // ISO date, payee, amount (negative = money out)
export type Mercury = { txns: Txn[]; assign: Record<string, string>; uploadedAt: string }

// ---------- Budget CSV ----------

function money(s: string | undefined): number {
  const t = (s || '').trim()
  const n = parseFloat(t.replace(/[$,()\s]/g, ''))
  if (isNaN(n)) return 0
  return t.startsWith('(') ? -n : n
}

const PAYROLL_LABEL = 'Payroll, taxes and bonuses'

export function parseBudgetCSV(text: string, priorRows?: string[][]): Budget {
  const rows = Papa.parse<string[]>(text, { skipEmptyLines: false }).data
  const wrong = () => new Error(`This doesn't look like the "Budget ${BUDGET_YEAR}" tab. Open that tab, then File → Download → Comma Separated Values.`)

  const headerAt = rows.findIndex(r => r.some(c => c.trim() === `Jan ${BUDGET_YEAR}`))
  if (headerAt < 0) throw wrong()
  const header = rows[headerAt].map(c => c.trim())
  const monthCols = MONTHS.map(m => header.indexOf(`${m} ${BUDGET_YEAR}`))
  const totalCol = header.indexOf(`${BUDGET_YEAR} total`)
  if (totalCol < 0 || monthCols.some(c => c < 0)) throw wrong()

  const line = (r: string[]): BudgetLine => ({
    label: r[0].trim(), months: monthCols.map(c => money(r[c])), total: money(r[totalCol]),
  })

  const services: BudgetLine[] = []
  const opex: BudgetLine[] = []
  const found: Record<string, BudgetLine> = {}
  let section: 'revenue' | 'middle' | 'opex' | 'after' | 'platform' = 'revenue'
  for (const r of rows.slice(headerAt + 1)) {
    const label = (r[0] || '').trim()
    if (!label) continue
    const indented = /^\s/.test(r[0])
    if (label === 'Total Revenue') { found.totalRevenue = line(r); section = 'middle' }
    else if (label === 'Opex') section = 'opex'
    else if (label === 'Total Opex') section = 'after'
    else if (label === 'Revenue by payment platform') section = 'platform'
    else if (section === 'revenue') { if (!indented) services.push(line(r)) }
    else if (section === 'opex') opex.push(line(r))
    else if (section === 'platform') found[`platform ${label}`] = line(r)
    else found[label] = line(r)
  }

  const need = (k: string) => { if (!found[k]) throw wrong(); return found[k] }

  // Payroll, payroll taxes and bonuses all leave the bank as payroll debits, so compare them as one.
  const isPayroll = (l: BudgetLine) => /^(payroll|bonus)/i.test(l.label)
  const payroll = opex.filter(isPayroll)
  const merged: BudgetLine = {
    label: PAYROLL_LABEL,
    months: MONTHS.map((_, i) => payroll.reduce((s, l) => s + l.months[i], 0)),
    total: payroll.reduce((s, l) => s + l.total, 0),
  }

  const priorCol = header.indexOf(`${BUDGET_YEAR - 1} actual`)
  const totalRevenueRow = rows.find(r => (r[0] || '').trim() === 'Total Revenue')
  const upRate = feeRate(need('Upwork fees'), need('platform Upwork'))
  const stRate = feeRate(need('Stripe fees'), need('platform Stripe'))

  return {
    priorRevenue: priorCol >= 0 ? money(totalRevenueRow?.[priorCol]) : 0,
    priorMonthlyRevenue: priorRows ? parsePriorRevenue(priorRows, upRate, stRate) : null,
    services,
    platform: { upwork: need('platform Upwork'), stripe: need('platform Stripe'), bank: need('platform Bank transfers') },
    totalRevenue: need('totalRevenue'),
    upworkFees: need('Upwork fees'),
    stripeFees: need('Stripe fees'),
    opex: [merged, ...opex.filter(l => !isPayroll(l))],
    openingCash: need('Opening cash').total,
    endingCash: need('Ending cash'),
    uploadedAt: new Date().toISOString(),
  }
}

// Share of platform revenue that the budget expects to go in fees.
const feeRate = (fee: BudgetLine, revenue: BudgetLine) => revenue.total > 0 ? fee.total / revenue.total : 0

// Last year's monthly revenue from the Mercury section of the sheet's actuals tab, with fees added back
// the same way the budget does it. Columns B to M are January to December.
function parsePriorRevenue(rows: string[][], upRate: number, stRate: number): number[] | null {
  const find = (label: string) => rows.find(r => (r[0] || '').trim() === label)
  const up = find('Upwork payouts'), st = find('Stripe payouts less Stripe debits'), bank = find('Bank transfers from clients')
  if (!up || !st || !bank) return null
  return MONTHS.map((_, i) => money(up[i + 1]) / (1 - upRate) + money(st[i + 1]) / (1 - stRate) + money(bank[i + 1]))
}

// What the budget expects to bill during the year (leaves out collections and timing adjustments).
export const budgetBilled = (b: Budget) =>
  b.services.filter(l => !/^(collections|less:)/i.test(l.label)).reduce((s, l) => s + l.total, 0)

// ---------- Mercury CSV ----------

function isoDate(s: string): string | null {
  const t = (s || '').trim()
  let m = t.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/)
  if (m) return `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`
  m = t.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4})/)
  if (!m) return null
  const year = m[3].length === 2 ? `20${m[3]}` : m[3]
  return `${year}-${m[1].padStart(2, '0')}-${m[2].padStart(2, '0')}`
}

export function parseMercuryCSV(text: string): Txn[] {
  const { data, meta } = Papa.parse<Record<string, string>>(text, { header: true, skipEmptyLines: true, transformHeader: h => h.trim() })
  const fields = meta.fields || []
  const dateCol = fields.find(f => f === 'Date (UTC)' || f === 'Date')
  if (!dateCol || !fields.includes('Description') || !fields.includes('Amount')) {
    throw new Error('This doesn’t look like a Mercury transactions export (it needs Date, Description and Amount columns).')
  }
  const txns: Txn[] = []
  for (const r of data) {
    if (fields.includes('Status') && r.Status?.trim() !== 'Sent') continue  // skip pending and failed
    const d = isoDate(r[dateCol])
    const a = parseFloat((r.Amount || '').replace(/[$,]/g, ''))
    if (!d || isNaN(a) || !d.startsWith(`${BUDGET_YEAR}-`)) continue
    txns.push({ d, p: (r.Description || '').trim(), a })
  }
  if (txns.length === 0) throw new Error(`No sent ${BUDGET_YEAR} transactions found in this file.`)
  return txns
}

// ---------- Payee categories ----------
// A category is 'upwork', 'stripe', 'bank', 'ignore', or the label of a budget expense line.

export const assignKey = (p: string, a: number) => `${p}|${a > 0 ? 'in' : 'out'}`

// [payee pattern, category when money comes in, category when money goes out]. First match wins.
const RULES: [RegExp, string, string][] = [
  [/upwork/i, 'upwork', 'Marketing'],
  [/stripe/i, 'stripe', 'stripe'],
  [/\bdtg\b|fedmed|langel|connectfor/i, 'bank', ''],
  [/quickbooks/i, '', 'Subscriptions'],
  [/intuit|\bedd\b/i, '', PAYROLL_LABEL],
  [/\bgaby\b|altion/i, '', 'Contractors'],
  [/pgup/i, '', 'John payouts (2026 clients)'],
  [/\brent\b/i, '', 'Rent'],
  [/t-mobile|spectrum/i, '', 'Utilities and internet'],
  [/google.*ads/i, '', 'Marketing'],
  [/google|canva|dropbox|microsoft/i, '', 'Subscriptions'],
  [/anthropic|claude|supabase|vercel|render\b/i, '', 'Hosting and AI usage'],
  [/\buber\b|\blyft\b/i, '', 'Meals and local travel'],
  [/\busps\b/i, '', 'Office, shipping and bank fees'],
  [/secretary of state/i, '', 'Tax prep and state filings'],
  [/franchise tax|\birs\b/i, '', 'Income taxes'],
]

// Returns '' when nobody has said what this payee is and no rule covers it.
export function categorize(t: Txn, assign: Record<string, string>, budget: Budget): string {
  const valid = (c: string) => ['upwork', 'stripe', 'bank', 'ignore'].includes(c) || budget.opex.some(l => l.label === c)
  const chosen = assign[assignKey(t.p, t.a)]
  if (chosen && valid(chosen)) return chosen
  const rule = RULES.find(([re]) => re.test(t.p))
  const guess = rule ? (t.a > 0 ? rule[1] : rule[2]) : ''
  return valid(guess) ? guess : ''
}

// ---------- Actuals ----------

const zeros = () => MONTHS.map(() => 0)

// Which budget revenue line a delivery type belongs to.
function serviceLine(delivery: string, services: BudgetLine[]): string | undefined {
  const first = delivery.split(',')[0].trim().toLowerCase()
  const pattern =
    first === 'custom tool' ? /dashboard/i :
    ['pd', 'bp', 'pitch deck', 'business plan', 'fm', 'fm update'].includes(first) ? /deck|plan/i :
    first === 'advisory' ? /advisory/i :
    first === 'bookkeeping setup' ? /tool setup/i :
    first === 'bookkeeping' ? /ongoing bookkeeping/i :
    first === 'fractional cfo' ? /cfo/i : null
  return pattern ? services.find(l => pattern.test(l.label))?.label : undefined
}

// Gross cash collected per service line per month, by invoice paid date.
export function serviceActuals(projects: Project[], budget: Budget): Record<string, number[]> {
  const out: Record<string, number[]> = {}
  for (const l of budget.services) if (!/^less:/i.test(l.label)) out[l.label] = zeros()
  const carried = budget.services.find(l => /^collections/i.test(l.label))?.label
  for (const p of projects) {
    const projectYear = parseInt(p.month.match(/\d{4}/)?.[0] || '0')
    for (const inv of p.invoices) {
      const paid = inv.isPaid ? isoDate(inv.paid) : null
      if (!paid || !paid.startsWith(`${BUDGET_YEAR}-`)) continue
      const label = projectYear && projectYear < BUDGET_YEAR ? carried : serviceLine(p.delivery, budget.services)
      if (label && out[label]) out[label][+paid.slice(5, 7) - 1] += inv.amt
    }
  }
  return out
}

export type BankActuals = {
  hasData: boolean[]
  upwork: number[]; stripe: number[]; bank: number[]  // revenue before platform fees
  upworkFees: number[]; stripeFees: number[]
  opex: Record<string, number[]>
  uncategorizedOut: number[]
  netCash: number[]
}

export function bankActuals(mercury: Mercury, budget: Budget): BankActuals {
  const a: BankActuals = {
    hasData: MONTHS.map(() => false),
    upwork: zeros(), stripe: zeros(), bank: zeros(), upworkFees: zeros(), stripeFees: zeros(),
    opex: Object.fromEntries(budget.opex.map(l => [l.label, zeros()])),
    uncategorizedOut: zeros(), netCash: zeros(),
  }
  for (const t of mercury.txns) {
    const m = +t.d.slice(5, 7) - 1
    a.hasData[m] = true
    a.netCash[m] += t.a
    const c = categorize(t, mercury.assign, budget)
    if (c === 'upwork' || c === 'stripe' || c === 'bank') a[c][m] += t.a
    else if (c && c !== 'ignore') a.opex[c][m] -= t.a
    else if (!c && t.a < 0) a.uncategorizedOut[m] -= t.a
  }
  // Mercury receives payouts after fees. Gross them up with the fee rates the budget itself uses.
  const up = feeRate(budget.upworkFees, budget.platform.upwork)
  const st = feeRate(budget.stripeFees, budget.platform.stripe)
  MONTHS.forEach((_, m) => {
    const upGross = a.upwork[m] / (1 - up), stGross = a.stripe[m] / (1 - st)
    a.upworkFees[m] = upGross - a.upwork[m]
    a.stripeFees[m] = stGross - a.stripe[m]
    a.upwork[m] = upGross
    a.stripe[m] = stGross
  })
  return a
}

// ---------- Storage (one row each in forecast_settings) ----------

async function load<T>(id: string): Promise<T | null> {
  const { data, error } = await supabase.from('forecast_settings').select('data').eq('id', id).maybeSingle()
  if (error) throw error
  return (data?.data as T | undefined) ?? null
}

async function save(id: string, data: unknown): Promise<void> {
  const { error } = await supabase
    .from('forecast_settings')
    .upsert({ id, data, updated_at: new Date().toISOString() }, { onConflict: 'id' })
  if (error) throw error
}

// The budget straight from the Google Sheet. 'upload' means the sheet isn't connected yet.
export async function readBudgetSheet(): Promise<Budget | 'upload' | 'restricted'> {
  const { data } = await supabase.auth.getSession()
  const res = await fetch('/api/budget-sheet', { headers: { Authorization: `Bearer ${data.session?.access_token}` } })
  if (res.status === 403) return 'restricted'
  const body = await res.json()
  if (!res.ok) throw new Error(body.error || 'Couldn’t read the Google Sheet')
  if (body.connected === false) return 'upload'
  return parseBudgetCSV(Papa.unparse(body.rows), body.prior)
}

export const loadBudget = () => load<Budget>(`budget-${BUDGET_YEAR}`)
export const saveBudget = (b: Budget) => save(`budget-${BUDGET_YEAR}`, b)
export const loadMercury = () => load<Mercury>(`mercury-${BUDGET_YEAR}`)
export const saveMercury = (m: Mercury) => save(`mercury-${BUDGET_YEAR}`, m)
