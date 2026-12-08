import { useEffect, useState } from 'react'
import { tr } from '@/i18n/core'

export function DataControls({ sessionId, onCleared }: { sessionId: string | null; onCleared: () => void }) {
  const [days, setDays] = useState(30)
  const [message, setMessage] = useState('')
  useEffect(() => {
    let active = true
    if (sessionId)
      void window.pixelsky?.aosk
        .load(sessionId)
        .then(s => {
          if (active) setDays(s?.retentionDays ?? 30)
        })
        .catch(e => {
          if (active) setMessage(String(e))
        })
    return () => {
      active = false
    }
  }, [sessionId])
  async function run(action: 'export' | 'clear' | 'retain', value?: number) {
    const api = window.pixelsky
    if (!api || !sessionId) return
    try {
      setMessage('')
      const record = await api.aosk.load(sessionId)
      if (!record) {
        setMessage(tr('aosk.emptyData'))
        return
      }
      if (action === 'clear') {
        if (!window.confirm(tr('aosk.clearConfirm'))) return
        await api.aosk.clear(sessionId, record.revision)
        onCleared()
      } else if (action === 'retain' && value) {
        await api.aosk.retention(sessionId, value, record.revision)
        setDays(value)
      } else if (action === 'export') {
        const trace = await api.aosk.trace(sessionId)
        const archive = await api.aosk.archive(sessionId)
        const path = await api.conversationExport.save({
          name: 'aosk-' + sessionId,
          ext: 'json',
          content: JSON.stringify({ schemaVersion: 1, sessionId, record, trace, archive }),
        })
        if (path) setMessage(path)
      }
    } catch (error) {
      setMessage(String(error))
    }
  }
  return (
    <details className="py-2 text-meta">
      <summary>{tr('aosk.data')}</summary>
      <label className="flex items-center gap-2 py-2">
        {tr('aosk.retention')}
        <select value={days} onChange={e => void run('retain', Number(e.target.value))}>
          {[1, 7, 30, 90, 365].map(n => (
            <option key={n} value={n}>
              {n}
            </option>
          ))}
        </select>
      </label>
      <div className="flex flex-wrap gap-3">
        <button type="button" onClick={() => void run('export')}>
          {tr('aosk.export')}
        </button>
        <button type="button" onClick={() => void run('clear')}>
          {tr('aosk.clear')}
        </button>
      </div>
      {message && (
        <p role="status" className="break-all">
          {message}
        </p>
      )}
    </details>
  )
}
