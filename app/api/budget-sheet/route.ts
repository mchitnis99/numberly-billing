// Reads the budget tab from the Google Sheet through the script in integrations/budget-sheet.gs.
// The script's link and key live only on the server.
//   BUDGET_SHEET_URL  the script's web app link
//   BUDGET_SHEET_KEY  the key made by the script
//   BUDGET_VIEWERS    optional, comma-separated emails; if set, only these members can see the budget
import { NextRequest, NextResponse } from 'next/server'
import { getMember } from '../../lib/memberAuth'

export async function GET(req: NextRequest) {
  const member = await getMember(req)
  if (!member) return NextResponse.json({ error: 'Please sign in again' }, { status: 401 })

  const viewers = (process.env.BUDGET_VIEWERS || '').split(',').map(v => v.trim().toLowerCase()).filter(Boolean)
  if (viewers.length && !viewers.includes(member.email)) {
    return NextResponse.json({ error: 'The budget is limited to certain people' }, { status: 403 })
  }

  const url = process.env.BUDGET_SHEET_URL?.trim()
  const key = process.env.BUDGET_SHEET_KEY?.trim()
  if (!url || !key) return NextResponse.json({ connected: false })

  try {
    const res = await fetch(`${url}?key=${encodeURIComponent(key)}`, { cache: 'no-store' })
    const body = await res.json()
    if (!body.rows) throw new Error(body.error || 'no rows')
    return NextResponse.json({ rows: body.rows, prior: body.prior })
  } catch (err) {
    const reason = err instanceof SyntaxError
      ? 'Google did not return the budget. Check that the script is deployed with access set to "Anyone".'
      : err instanceof Error ? err.message : String(err)
    return NextResponse.json({ error: `Couldn't read the Google Sheet: ${reason}` }, { status: 502 })
  }
}
