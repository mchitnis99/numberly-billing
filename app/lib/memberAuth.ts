// Server-side check used by API routes: is this request from a signed-in member of the app?
import { NextRequest } from 'next/server'
import { createClient } from '@supabase/supabase-js'

export async function getMember(req: NextRequest): Promise<{ email: string } | null> {
  const token = req.headers.get('authorization')?.replace(/^Bearer /, '')
  if (!token) return null
  const db = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, {
    global: { headers: { Authorization: `Bearer ${token}` } },
    auth: { persistSession: false },
  })
  const { data: { user } } = await db.auth.getUser(token)
  if (!user) return null
  const { data } = await db.from('app_members').select('user_id').eq('user_id', user.id).maybeSingle()
  return data ? { email: (user.email || '').toLowerCase() } : null
}
