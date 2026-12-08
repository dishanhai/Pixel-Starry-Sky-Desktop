import { useState } from 'react'
import { tr } from '@/i18n/core'
import type { AoskMemory } from '../../../../../shared/types/aosk-storage'

export function MemoryPicker({
  id,
  selected,
  select,
}: {
  id: string
  selected: AoskMemory[]
  select: (v: AoskMemory[]) => void
}) {
  const [rows, setRows] = useState<AoskMemory[] | null>(null)
  const [error, setError] = useState('')
  return (
    <details
      className="text-meta"
      onToggle={e => {
        if (e.currentTarget.open)
          void window.pixelsky?.aosk
            .memories(id)
            .then(setRows)
            .catch(e => setError(String(e)))
      }}
    >
      <summary>{tr('aosk.memoryPick')}</summary>
      {error && <p role="alert">{error}</p>}
      {rows?.length === 0 && <p>{tr('aosk.memoryEmpty')}</p>}
      {rows?.map(row => (
        <label key={row.taskId} className="flex gap-1 py-1">
          <input
            type="checkbox"
            checked={selected.some(r => r.taskId === row.taskId)}
            onChange={e =>
              select(e.target.checked ? [...selected, row] : selected.filter(r => r.taskId !== row.taskId))
            }
          />
          {row.goal}
        </label>
      ))}
    </details>
  )
}
