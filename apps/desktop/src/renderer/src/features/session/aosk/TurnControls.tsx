import { useState } from 'react'
import { tr } from '@/i18n/core'
import { getEngineState } from '@/features/engine/store'
import type { SessionSnapshot } from '@pixelsky/protocol'
import type { MonitorRecord } from './record'

/** Only controls the queue entry or turn that can be correlated with a persisted dispatch. */
export function TurnControls({
  session,
  record,
  onWithdraw,
  onAbandon,
}: {
  session: SessionSnapshot
  record: MonitorRecord
  onWithdraw: (id: string) => Promise<void>
  onAbandon: (id: string) => Promise<void>
}) {
  const [message, setMessage] = useState('')
  const [working, setWorking] = useState(false)
  const [confirm, setConfirm] = useState(false)
  const active = record.activeDispatch
  const bound = record.task?.stages.find(s => s.id === active?.stageId)?.turnId
  const ownQueue = session.queue.find(q => q.id === active?.id)
  const sessionId = session.record.id
  const live = bound && bound === session.turnId
  if (!active) return null
  const run = async (f: () => Promise<string>) => {
    setWorking(true)
    try {
      setMessage(await f())
    } catch (e) {
      setMessage(String(e))
    } finally {
      setWorking(false)
    }
  }
  const button = 'press rounded-md px-2 py-1.5 text-meta text-fg-secondary hover:bg-hover disabled:opacity-40'
  return (
    <section className="space-y-1 border-t border-line-subtle pt-2 text-meta">
      <div>
        {tr('aosk.engineState')} · {session.state} {bound && <code className="break-all">{bound}</code>}
      </div>
      {live && (
        <button
          type="button"
          className={button}
          disabled={working}
          onClick={() =>
            void run(async () => {
              const result = await window.pixelsky!.engine.interruptTurn(sessionId, bound)
              return tr(result ? 'aosk.interruptSent' : 'aosk.terminal')
            })
          }
        >
          {tr('aosk.stop')}
        </button>
      )}
      {ownQueue && ownQueue.status === 'queued' && (
        <button
          type="button"
          className={button}
          disabled={working}
          onClick={() =>
            void run(async () => {
              await window.pixelsky!.engine.cancelQueued(sessionId, active.id)
              await onWithdraw(active.id)
              return tr('aosk.withdrawn')
            })
          }
        >
          {tr('aosk.withdraw')}
        </button>
      )}
      {live && session.flags.steerAvailable && (
        <div>
          <span>{tr('aosk.steerHelp')}</span>
          {session.queue
            .filter(q => q.id !== active.id && q.status === 'queued')
            .map(q => (
              <button
                type="button"
                className={button}
                disabled={working}
                key={q.id}
                onClick={() =>
                  void run(async () => {
                    if (getEngineState().snapshots[sessionId]?.turnId !== bound) throw Error(tr('aosk.terminal'))
                    await window.pixelsky!.engine.steerQueued(sessionId, q.id, bound)
                    return tr('aosk.steerSent')
                  })
                }
              >
                {tr('aosk.steer')} · {q.text.slice(0, 70)}
              </button>
            ))}
        </div>
      )}
      {!bound &&
        !ownQueue &&
        session.state === 'idle' &&
        !session.turnId &&
        !session.items.some(i => i.kind === 'user' && i.id === active.id) && (
          <button
            type="button"
            className={button}
            disabled={working}
            onClick={() => {
              if (!confirm) {
                setConfirm(true)
                return
              }
              void run(async () => {
                await onAbandon(active.id)
                setConfirm(false)
                return tr('aoskPlan.abandoned')
              })
            }}
          >
            {tr(confirm ? 'aoskPlan.confirmAbandon' : 'aoskPlan.abandon')}
          </button>
        )}
      {message && (
        <p role="status" className="break-words text-fg-muted">
          {message}
        </p>
      )}
    </section>
  )
}
