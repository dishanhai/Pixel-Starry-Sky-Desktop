import { useEffect, useRef, useState } from 'react'
import type { AoskTrace } from '../../../../../shared/types/aosk-storage'
import { tr } from '@/i18n/core'
import { navigateToItem } from '@/features/search/navigation'

const ROW = 26
const HEIGHT = 156

export function TraceList({ sessionId }: { sessionId: string }) {
  const [rows, setRows] = useState<AoskTrace[]>([])
  const [error, setError] = useState('')
  const [top, setTop] = useState(0)
  const [follow, setFollow] = useState(true)
  const scroller = useRef<HTMLDivElement>(null)
  useEffect(() => {
    let alive = true
    let reading = false
    const read = async () => {
      if (reading || !window.pixelsky) return
      reading = true
      try {
        const result = await window.pixelsky.aosk.trace(sessionId)
        if (alive) {
          setRows(result)
          setError('')
        }
      } catch (e) {
        if (alive) setError(String(e))
      } finally {
        reading = false
      }
    }
    void read()
    const interval = setInterval(() => void read(), 2500)
    return () => {
      alive = false
      clearInterval(interval)
    }
  }, [sessionId])
  const tail = rows.at(-1)
  useEffect(() => {
    if (follow && scroller.current) scroller.current.scrollTop = scroller.current.scrollHeight
  }, [tail?.at, tail?.ref, follow])
  const first = Math.max(0, Math.min(rows.length - 1, Math.floor(top / ROW) - 3))
  const visible = rows.slice(first, first + Math.ceil(HEIGHT / ROW) + 7)
  return (
    <section className="shrink-0 border-t border-line-subtle px-3 text-meta" aria-label={tr('aosk.trace')}>
      <header className="flex items-center justify-between py-1">
        <strong>
          {tr('aosk.trace')} · {rows.length}
        </strong>
        <label className="flex items-center gap-1">
          <input type="checkbox" checked={follow} onChange={e => setFollow(e.target.checked)} />
          {tr('aosk.follow')}
        </label>
      </header>
      {error && (
        <p role="alert" className="text-danger">
          {error}
        </p>
      )}
      <div
        tabIndex={0}
        ref={scroller}
        className="overflow-auto overscroll-contain"
        style={{ height: Math.min(rows.length * ROW, HEIGHT) }}
        onScroll={e => setTop(e.currentTarget.scrollTop)}
      >
        <div className="relative" style={{ height: rows.length * ROW }} role="list">
          {visible.map((r, i) => (
            <div
              key={first + i}
              role="listitem"
              aria-posinset={first + i + 1}
              aria-setsize={rows.length}
              className="absolute inset-x-0 flex min-w-0 items-center gap-2"
              style={{ top: (first + i) * ROW, height: ROW }}
            >
              <time>{new Date(r.at).toLocaleTimeString()}</time>
              <span>{r.type}</span>
              {r.type === 'item_completed' ? (
                <button
                  type="button"
                  className="min-w-0 truncate text-accent-fg hover:underline"
                  title={r.ref}
                  onClick={() => navigateToItem(sessionId, r.ref)}
                >
                  {r.detail} · {r.ref}
                </button>
              ) : (
                <span title={r.ref} className="min-w-0 truncate text-fg-muted">
                  {r.detail} · {r.ref}
                </span>
              )}
            </div>
          ))}
        </div>
      </div>
    </section>
  )
}
