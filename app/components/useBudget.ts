'use client'

import { useCallback, useEffect, useState } from 'react'
import { Budget, Mercury, readBudgetSheet, loadBudget, loadMercury } from '../lib/budget'

export type BudgetSource = 'sheet' | 'upload' | 'restricted'

// The budget and bank transactions, shared by the summary cards and the Budget tab.
export function useBudget(enabled: boolean) {
  const [budget, setBudget] = useState<Budget | null>(null)
  const [mercury, setMercury] = useState<Mercury | null>(null)
  const [source, setSource] = useState<BudgetSource>('sheet')
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')

  const reload = useCallback(async () => {
    try {
      const sheet = await readBudgetSheet()
      if (sheet === 'restricted') { setSource('restricted'); return }
      setSource(sheet === 'upload' ? 'upload' : 'sheet')
      setBudget(sheet === 'upload' ? await loadBudget() : sheet)
      setMercury(await loadMercury())
      setError('')
    } catch (err) {
      setError(err instanceof Error ? err.message : (err as { message?: string }).message || 'Couldn’t load the budget')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => { if (enabled) reload() }, [enabled, reload])

  return { budget, mercury, source, loading, error, setBudget, setMercury, reload }
}

export type BudgetData = ReturnType<typeof useBudget>
