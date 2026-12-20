import { supabase } from './supabase'
import { Project } from './data'

export const FORECAST_YEAR = 2027
export const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

export type StreamKey = 'tool' | 'decks' | 'cfo'

// `deliveries` are the delivery-type values (see DELIVERY_OPTIONS in page.tsx) that count toward each stream.
export const STREAMS: { key: StreamKey; label: string; deliveries: string[]; color: string }[] = [
  { key: 'tool', label: 'Custom Tool', deliveries: ['Custom Tool'], color: '#9BD13F' },
  { key: 'decks', label: 'Decks / Business Plans', deliveries: ['PD', 'Pitch Deck', 'BP', 'Business Plan'], color: '#8E6BE8' },
  { key: 'cfo', label: 'Fractional CFO', deliveries: ['Fractional CFO'], color: '#E5C13A' },
]

export type StreamPlan = { count: number[]; price: number[] }
export type ExpenseLine = { id: string; name: string; amounts: number[] }
export type ForecastData = { streams: Record<StreamKey, StreamPlan>; expenses: ExpenseLine[] }
export type StreamActuals = Record<StreamKey, { count: number[]; revenue: number[] }>

export const sum = (a: number[]) => a.reduce((s, x) => s + x, 0)
export const streamRevenue = (plan: StreamPlan) => plan.count.map((c, i) => c * plan.price[i])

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
    const count = Math.round((deals / 6) * 10) / 10
    const price = deals > 0 ? Math.round(sum(a.revenue.slice(6)) / deals) : 0
    out[s.key] = { count: Array(12).fill(count), price: Array(12).fill(price) }
  }
  return out
}

export function defaultForecast(projects: Project[]): ForecastData {
  return { streams: defaultStreams(projects), expenses: [] }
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
  | { status: 'ok'; data: ForecastData | null }
  | { status: 'no-table' }
  | { status: 'error'; message: string }

export async function loadForecast(): Promise<LoadResult> {
  const { data, error } = await supabase.from('forecast_settings').select('data').eq('id', ROW_ID).maybeSingle()
  if (error) {
    const missing = error.code === 'PGRST205' || error.code === '42P01' || /could not find the table|does not exist/i.test(error.message)
    return missing ? { status: 'no-table' } : { status: 'error', message: error.message }
  }
  return { status: 'ok', data: (data?.data as ForecastData | undefined) ?? null }
}

export async function saveForecast(data: ForecastData): Promise<void> {
  const { error } = await supabase
    .from('forecast_settings')
    .upsert({ id: ROW_ID, data, updated_at: new Date().toISOString() }, { onConflict: 'id' })
  if (error) throw error
}
