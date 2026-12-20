import { supabase } from './supabase'
import { Project } from './data'

export const FORECAST_YEAR = 2027
export const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

export type StreamKey = 'tool' | 'decks' | 'cfo' | 'fm' | 'fmUpdate' | 'advisory'

// `deliveries` are the delivery-type values (see DELIVERY_OPTIONS in page.tsx) that count toward each stream.
export const STREAMS: { key: StreamKey; label: string; deliveries: string[]; color: string }[] = [
  { key: 'tool', label: 'Custom Tool', deliveries: ['Custom Tool'], color: '#9BD13F' },
  { key: 'decks', label: 'Decks / Business Plans', deliveries: ['PD', 'Pitch Deck', 'BP', 'Business Plan'], color: '#8E6BE8' },
  { key: 'cfo', label: 'Fractional CFO', deliveries: ['Fractional CFO'], color: '#E5C13A' },
  { key: 'fm', label: 'FM', deliveries: ['FM'], color: '#1D9E75' },
  { key: 'fmUpdate', label: 'FM Update', deliveries: ['FM Update'], color: '#378ADD' },
  { key: 'advisory', label: 'Advisory', deliveries: ['Advisory'], color: '#F2994A' },
]

// Every month takes the average unless it has an override (null = use the average).
export type Overrides = (number | null)[]
export type StreamPlan = { avgCount: number; avgPrice: number; countOverrides: Overrides; priceOverrides: Overrides }
// `pctOfRevenue` lines treat `avg` as a percentage of that month's total revenue instead of dollars.
export type ExpenseLine = { id: string; name: string; avg: number; overrides: Overrides; pctOfRevenue?: boolean }
export type ForecastData = { streams: Record<StreamKey, StreamPlan>; expenses: ExpenseLine[] }
export type StreamActuals = Record<StreamKey, { count: number[]; revenue: number[] }>

export const sum = (a: number[]) => a.reduce((s, x) => s + x, 0)
export const noOverrides = (): Overrides => Array(12).fill(null)
export const effective = (avg: number, overrides: Overrides) => overrides.map(o => o ?? avg)
export const streamCounts = (p: StreamPlan) => effective(p.avgCount, p.countOverrides)
export const streamPrices = (p: StreamPlan) => effective(p.avgPrice, p.priceOverrides)
export const streamRevenue = (p: StreamPlan) => streamCounts(p).map((c, i) => c * streamPrices(p)[i])
export const expenseAmounts = (e: ExpenseLine, revenue: number[]) =>
  e.pctOfRevenue ? revenue.map(r => (r * e.avg) / 100) : effective(e.avg, e.overrides)

function parseMonth(m: string): { mon: number; year: number } | null {
  const match = (m || '').replace(/,/g, '').trim().match(/^([A-Za-z]{3})[A-Za-z]*[\s-](\d{2,4})$/)
  if (!match) return null
  const mon = MONTHS.indexOf(match[1][0].toUpperCase() + match[1].slice(1).toLowerCase())
  if (mon < 0) return null
  const yr = parseInt(match[2])
  return { mon, year: yr < 100 ? 2000 + yr : yr }
}

// Deals and booked revenue per stream per month for a year. A project can have several delivery
// types ("FM, Advisory"); like the KPI delivery chart, its Booked Amount is split evenly across
// them, and it counts as one deal in each stream it touches.
export function streamActuals(projects: Project[], year: number): StreamActuals {
  const out = {} as StreamActuals
  for (const s of STREAMS) out[s.key] = { count: Array(12).fill(0), revenue: Array(12).fill(0) }
  for (const p of projects) {
    const m = parseMonth(p.month)
    if (!m || m.year !== year) continue
    const types = (p.delivery || '').split(',').map(t => t.trim()).filter(Boolean)
    if (types.length === 0) continue
    const share = p.amount / types.length
    for (const s of STREAMS) {
      const hits = types.filter(t => s.deliveries.includes(t)).length
      if (hits === 0) continue
      out[s.key].count[m.mon] += 1
      out[s.key].revenue[m.mon] += share * hits
    }
  }
  return out
}

// Starting point for a stream: the trailing six months (Jul–Dec of the prior year) run-rate.
export function defaultStreams(projects: Project[]): Record<StreamKey, StreamPlan> {
  const actuals = streamActuals(projects, FORECAST_YEAR - 1)
  const out = {} as Record<StreamKey, StreamPlan>
  for (const s of STREAMS) {
    const a = actuals[s.key]
    const deals = sum(a.count.slice(6))
    out[s.key] = {
      avgCount: Math.round((deals / 6) * 10) / 10,
      avgPrice: deals > 0 ? Math.round(sum(a.revenue.slice(6)) / deals) : 0,
      countOverrides: noOverrides(),
      priceOverrides: noOverrides(),
    }
  }
  return out
}

// What's stored may be the current shape, an older one (a value per month with no average), or
// missing a stream added later — bring all of them to the current shape.
type RawPlan = Partial<StreamPlan> & { count?: number[]; price?: number[] }
type RawExpense = Partial<ExpenseLine> & { amounts?: number[] }
export type RawForecast = { streams?: Partial<Record<StreamKey, RawPlan>>; expenses?: RawExpense[] }

function mode(values: number[]): number {
  const counts = new Map<number, number>()
  for (const v of values) counts.set(v, (counts.get(v) || 0) + 1)
  return [...counts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? 0
}
const pad = (o: Overrides | undefined): Overrides => Array.from({ length: 12 }, (_, i) => o?.[i] ?? null)
const fromMonthly = (values: number[]): { avg: number; overrides: Overrides } => {
  const avg = mode(values)
  return { avg, overrides: Array.from({ length: 12 }, (_, i) => (values[i] === avg || values[i] === undefined ? null : values[i])) }
}

export function normalizeForecast(raw: RawForecast | null, projects: Project[]): ForecastData {
  const defaults = defaultStreams(projects)
  const streams = {} as Record<StreamKey, StreamPlan>
  for (const s of STREAMS) {
    const r = raw?.streams?.[s.key]
    if (r && typeof r.avgCount === 'number' && typeof r.avgPrice === 'number') {
      streams[s.key] = { avgCount: r.avgCount, avgPrice: r.avgPrice, countOverrides: pad(r.countOverrides), priceOverrides: pad(r.priceOverrides) }
    } else if (r && Array.isArray(r.count) && Array.isArray(r.price)) {
      const c = fromMonthly(r.count), pr = fromMonthly(r.price)
      streams[s.key] = { avgCount: c.avg, avgPrice: pr.avg, countOverrides: c.overrides, priceOverrides: pr.overrides }
    } else {
      streams[s.key] = defaults[s.key]
    }
  }
  const expenses = (raw?.expenses ?? []).map((e): ExpenseLine => {
    const id = e.id || Date.now().toString(36)
    const name = e.name || ''
    if (typeof e.avg === 'number') return { id, name, avg: e.avg, overrides: pad(e.overrides), ...(e.pctOfRevenue ? { pctOfRevenue: true } : {}) }
    const m = fromMonthly(e.amounts ?? [])
    return { id, name, avg: m.avg, overrides: m.overrides }
  })
  return { streams, expenses }
}

const ROW_ID = `forecast-${FORECAST_YEAR}`

export const FORECAST_SETUP_SQL = `create table public.forecast_settings (
  id text primary key,
  data jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);

alter table public.forecast_settings enable row level security;

create policy "Allow anon full access"
  on public.forecast_settings
  for all
  to anon
  using (true)
  with check (true);`

export type LoadResult =
  | { status: 'ok'; data: RawForecast | null }
  | { status: 'no-table' }
  | { status: 'error'; message: string }

export async function loadForecast(): Promise<LoadResult> {
  const { data, error } = await supabase.from('forecast_settings').select('data').eq('id', ROW_ID).maybeSingle()
  if (error) {
    const missing = error.code === 'PGRST205' || error.code === '42P01' || /could not find the table|does not exist/i.test(error.message)
    return missing ? { status: 'no-table' } : { status: 'error', message: error.message }
  }
  return { status: 'ok', data: (data?.data as RawForecast | undefined) ?? null }
}

export async function saveForecast(data: ForecastData): Promise<void> {
  const { error } = await supabase
    .from('forecast_settings')
    .upsert({ id: ROW_ID, data, updated_at: new Date().toISOString() }, { onConflict: 'id' })
  if (error) throw error
}
