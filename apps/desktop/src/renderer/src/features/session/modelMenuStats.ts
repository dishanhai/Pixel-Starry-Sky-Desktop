import { cacheHitRate, estimateCost, officialPrice, totalTokens, type UsageGroupRow } from '@pixelsky/protocol'
import { useEffect, useState } from 'react'
import { onUsageChange } from '@/features/usage/source'
import { bridge } from '@/features/engine'

export function useModelMenuUsage(open: boolean): ReadonlyMap<string, UsageGroupRow> | null {
  const [stats, setStats] = useState<ReadonlyMap<string, UsageGroupRow> | null>(null)
  useEffect(() => {
    if (!open || !bridge?.modelUsageMonth) return
    const api = bridge
    let version = 0
    const refresh = () => {
      const id = ++version
      void api.modelUsageMonth!()
        .then(rows => {
          if (id === version) setStats(new Map(rows.map(row => [row.key, row])))
        })
        .catch(() => {
          if (id === version) setStats(null)
        })
    }
    refresh()
    let timer: ReturnType<typeof setTimeout> | undefined
    const off = onUsageChange(() => {
      timer ??= setTimeout(() => {
        timer = undefined
        refresh()
      }, 3_000)
    })
    return () => {
      ++version
      clearTimeout(timer)
      off()
    }
  }, [open])
  return stats
}

export function modelMenuStats(
  id: string,
  rows: ReadonlyMap<string, UsageGroupRow> | null,
  configured?: number,
  catalog?: number,
  resolved?: string,
) {
  const model = resolved ?? id
  const candidate = officialPrice(model)
  const price =
    candidate && (candidate.model === model || model === candidate.vendor + '/' + candidate.model) ? candidate : null
  const row = rows?.get(id) ?? (resolved ? rows?.get(resolved) : undefined)
  return {
    context: configured ?? catalog ?? price?.contextWindow ?? null,
    configured: configured !== undefined,
    row,
    cache: row ? cacheHitRate(row) : null,
    apiUsd: row && !row.costKnown && totalTokens(row) > 0 ? estimateCost(row, price) : null,
    historyReady: rows !== null,
  }
}
