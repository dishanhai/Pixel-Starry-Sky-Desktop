import { useEffect, useRef, useState } from 'react'
import { tr } from '@/i18n/core'
import { getEngineState } from '@/features/engine/store'
import { observe, nextStage, transition, type Command, type Task } from '../../../../../shared/aosk'
import { emptyRecord, readRecord, type MonitorRecord } from './record'
import type { EngineEvent, SessionSnapshot } from '@pixelsky/protocol'
import { stageInstruction, type StageInput } from './startTask'

type Edit = (previous: MonitorRecord) => MonitorRecord

/** One writer per mounted controller. The host checks the revision across windows.
 * A dispatch intent reaches disk before we send anything to an agent. */
export function useRuntime(id: string | null) {
  const [record, setRecord] = useState<MonitorRecord>(emptyRecord)
  const [readyId, setReadyId] = useState<string | null>(null)
  const ready = id !== null && readyId === id
  const [error, setError] = useState('')
  const ref = useRef({ data: emptyRecord(), revision: 0, live: true, loaded: false, pending: Promise.resolve() })
  const completion = useRef<Extract<EngineEvent, { type: 'turn_completed' }> | undefined>(undefined)

  useEffect(() => {
    const ctx = ref.current
    let active = true
    ctx.live = true
    ctx.loaded = false
    setReadyId(null)
    if (id)
      void window.pixelsky?.aosk.watch(id, true).catch(e => {
        if (active) setError(String(e))
      })
    const off =
      id &&
      window.pixelsky?.engine.onEvent(e => {
        if (e.kind === 'session' && e.sessionId === id && e.event.type === 'item_completed'
          && e.event.item.kind === 'aosk' && e.event.item.role === 'correction') void reload().catch(() => {})
        if (e.kind === 'session' && e.sessionId === id && e.event.type === 'turn_completed') {
          completion.current = e.event
          const snapshot = getEngineState().snapshots[id]
          if (snapshot) reconcile(snapshot)
        }
      })
    const rechecked = (event: Event) => {
      if (id && (event as CustomEvent<string>).detail === id) void reload().catch(() => {})
    }
    window.addEventListener('pixelsky:aosk-rechecked', rechecked)
    if (id)
      void window.pixelsky?.aosk
        .load(id)
        .then(result => {
          if (!active) return
          const data = result ? readRecord(result.data, id) : emptyRecord()
          if (!data) throw Error(tr('aosk.invalid'))
          ctx.data = data
          ctx.revision = result?.revision ?? 0
          ctx.loaded = true
          setRecord(data)
          setReadyId(id)
        })
        .catch(e => {
          if (ctx.live) setError(String(e))
        })
    return () => {
      active = false
      ctx.live = false
      window.removeEventListener('pixelsky:aosk-rechecked', rechecked)
      if (off) off()
      if (id) void window.pixelsky?.aosk.watch(id, false).catch(() => {})
    }
  }, [id]) // eslint-disable-line react-hooks/exhaustive-deps

  function mutate(edit: Edit, after?: (data: MonitorRecord, revision: number) => Promise<void>): Promise<void> {
    const ctx = ref.current
    const call = ctx.pending.then(async () => {
      if (!id || !ctx.live || !ctx.loaded || !window.pixelsky) throw Error(tr('aosk.stale'))
      const updated = edit(ctx.data)
      if (updated === ctx.data) return
      let revision: number
      try {
        revision = await window.pixelsky.aosk.save(id, updated, ctx.revision)
      } catch (e) {
        // Reconcile stale revisions; never replay an intent against a different record.
        const actual = await window.pixelsky.aosk.load(id)
        const restored = actual && readRecord(actual.data, id)
        if (restored && ctx.live) {
          ctx.data = restored
          ctx.revision = actual.revision
          setRecord(restored)
        }
        throw e
      }
      ctx.data = updated
      ctx.revision = revision
      if (ctx.live) setRecord(updated)
      // Committing an intent and opening another tab can overlap. Complete its
      // authorized dispatch to the original session before acknowledging the draft.
      if (after) await after(updated, revision)
    })
    ctx.pending = call.catch(e => {
      if (ctx.live) setError(e instanceof Error ? e.message : String(e))
    })
    return call
  }

  const command = (c: Command) =>
    mutate(r => {
      if (!r.task) throw Error(tr('aosk.noTask'))
      const task = transition(r.task, c, Date.now())
      if (task === r.task) throw Error(tr('aosk.terminal'))
      return { ...r, task }
    })

  async function dispatch(
    initial?: Task,
    compose: StageInput = text => ({ text }),
    backgroundRoutes?: MonitorRecord['backgroundRoutes'],
  ) {
    const clientMessageId = crypto.randomUUID()
    try {
      await mutate(
        r => {
          const task = initial ?? r.task
          if (!task || !id) throw Error(tr('aosk.noTask'))
          if (initial && (r.activeDispatch || (r.task && !['cancelled', 'completed'].includes(r.task.state))))
            throw Error(tr('aosk.busy'))
          const stage = nextStage(task)
          const snap = getEngineState().snapshots[id]
          if (!snap || snap.state !== 'idle' || snap.queue.length || snap.pending.length)
            throw Error(tr('aosk.startError'))
          if (!stage) throw Error(tr(task.budget !== null ? 'aosk.limited' : 'aosk.terminal'))
          if (task.budget !== null && task.stages.some(s => s.attempt && s.spent === null))
            throw Error(tr('aosk.sendLimit'))
          return {
            ...r,
            ...(backgroundRoutes ? { backgroundRoutes } : {}),
            supervise: r.supervise || (!!initial && task.stages.length > 1),
            distill: r.distill || (!!initial && task.stages.length > 1),
            task: transition(task, { type: 'dispatch', stageId: stage.id }, Date.now()),
            activeDispatch: { id: clientMessageId, stageId: stage.id },
          }
        },
        async (r, revision) => {
          const task = r.task!
          const stage = task.stages.find(s => s.id === r.activeDispatch!.stageId)!
          const text = stageInstruction(task, stage)
          await window.pixelsky!.aosk.dispatch(id!, { ...compose(text), clientMessageId }, revision)
        },
      )
    } catch (error) {
      if (String(error).includes('AOSK_REJECTED:')) {
        const rejected = (r: MonitorRecord): MonitorRecord => {
          if (!r.task || r.activeDispatch?.id !== clientMessageId) return r
          const task = transition(r.task, { type: 'dispatchRejected', stageId: r.activeDispatch.stageId }, Date.now())
          return task === r.task ? r : { ...r, task, activeDispatch: null }
        }
        if (ref.current.live) await mutate(rejected)
        else if (id) {
          const api = window.pixelsky!.aosk
          const latest = await api.load(id)
          const record = latest && readRecord(latest.data, id)
          if (record && latest) {
            const updated = rejected(record)
            if (updated !== record) await api.save(id, updated, latest.revision)
          }
        }
      }
      throw error
    }
  }

  function reconcile(snap: SessionSnapshot) {
    const update = (r: MonitorRecord): MonitorRecord => {
      const active = r.activeDispatch
      if (!r.task || !active) return r
      let task = r.task
      const stage = task.stages.find(s => s.id === active.stageId)
      if (stage?.state !== 'running') return r
      if (!stage.turnId) {
        const receipt = snap.items.find(i => i.id === active.id && i.kind === 'user')
        if (receipt?.kind === 'user' && receipt.turnId)
          task = transition(task, { type: 'bind', stageId: stage.id, turnId: receipt.turnId }, Date.now())
      }
      task = observe(task, snap, Date.now(), completion.current)
      return task === r.task
        ? r
        : { ...r, task, activeDispatch: task.stages.some(s => s.state === 'running') ? active : null }
    }
    if (update(ref.current.data) !== ref.current.data) void mutate(update).catch(() => {})
  }
  // On restart an engine may have supplied a completion event without a usage
  // item. Recover only the receipt bearing this exact native turn identifier.
  const bound = record.task?.stages.find(s => s.state === 'running')?.turnId
  useEffect(() => {
    if (!id || !bound || !window.pixelsky) return
    const snapshot = getEngineState().snapshots[id]
    if (snapshot?.turnId === bound) return
    let alive = true
    void window.pixelsky.aosk
      .trace(id)
      .then(rows => {
        if (!alive) return
        const end = rows.findLast(e => e.type === 'turn_completed' && e.ref === bound)
        if (end && (end.detail === 'completed' || end.detail === 'failed' || end.detail === 'interrupted')) {
          completion.current = { type: 'turn_completed', turnId: bound, outcome: end.detail, error: null }
          const current = getEngineState().snapshots[id]
          if (current) reconcile(current)
        }
      })
      .catch(e => {
        if (alive) setError(String(e))
      })
    return () => {
      alive = false
    }
  }, [id, bound]) // eslint-disable-line react-hooks/exhaustive-deps
  async function reload() {
    if (!id || !window.pixelsky) return
    const ctx = ref.current
    const refresh = ctx.pending.then(async () => {
      const latest = await window.pixelsky!.aosk.load(id)
      if (!ctx.live) return
      const data = latest ? readRecord(latest.data, id) : emptyRecord()
      if (!data) throw Error(tr('aosk.invalid'))
      ctx.revision = latest?.revision ?? 0
      ctx.data = data
      completion.current = undefined
      setRecord(data)
      setError('')
    })
    ctx.pending = refresh.catch(e => {
      if (ctx.live) setError(String(e))
    })
    return refresh
  }
  return { record, ready, error, setError, mutate, command, dispatch, reconcile, reload, ref }
}
