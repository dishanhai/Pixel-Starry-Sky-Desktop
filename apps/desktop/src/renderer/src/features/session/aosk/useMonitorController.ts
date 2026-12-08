import { useEffect, useRef, useState } from 'react'
import { useI18n } from '@/i18n/I18nProvider'
import { tr } from '@/i18n/core'
import { useEngineState } from '@/features/engine/store'
import type { ComposerController } from '@/features/engine'
import { machineOf } from '@/features/machines/store'
import {
  createTask,
  planCandidates,
  specification,
  nextStage,
  transition,
  type Mode,
  type Command,
  type Preference,
  type Strategy,
  type Task,
} from '../../../../../shared/aosk'
import type { AoskRole } from '../../../../../shared/types/ai'
import type { PromptOptimizer } from '../PromptOptimize'
import { useAoskRoutes } from '../AoskRoutes'
import { useExecutionRoute } from './ExecutionRoute'
import type { AoskMemory } from '../../../../../shared/types/aosk-storage'
import { useRuntime } from './useRuntime'
import { hasReviewTrigger, recentEvidence, workspaceRoots } from './evidence'
import { supervisedAssessment } from './supervision'
import { exactChecks } from './acceptance'
import type { Action } from './commands'
import { preparePlan } from './preparePlan'
import { startCreated, type StageInput } from './startTask'
import type { Report } from './record'
import { clearProjection, publishProjection, type View } from './Projection'
export interface MonitorRequest {
  seq: number
  owner: string
  action: Action
  argument?: string
}
export interface MonitorProps {
  live: ComposerController
  optimizer: PromptOptimizer
  text: string
  attached: boolean
  withDraft: (goal: string, submit: (compose: StageInput) => Promise<void>) => Promise<void>
  request: MonitorRequest | null
}
export function useMonitorController({ live, optimizer, text, withDraft, request }: MonitorProps) {
  const session = live.sessionId
  const id = session && machineOf(session) === 'local' ? session : null
  const { locale } = useI18n()
  const [open, setOpen] = useState(false)
  const rt = useRuntime(id)
  const { task } = rt.record
  const tracking =
    open ||
    !!request ||
    !!rt.record.activeDispatch ||
    rt.record.supervise ||
    rt.record.distill ||
    (!!task && !['completed', 'cancelled'].includes(task.state))
  const snap = useEngineState(s => (session && tracking ? (s.snapshots[session] ?? null) : null))
  const [goal, setGoal] = useState('')
  const [draftReports, setDraftReports] = useState<Report[]>([])
  const [planText, setPlanText] = useState('')
  const [memories, setMemories] = useState<AoskMemory[]>([])
  const [planGoal, setPlanGoal] = useState('')
  const [preference, setPreference] = useState<Preference>('balanced')
  const execRoute = useExecutionRoute(live, snap, open, task?.preference ?? preference)
  const [strategy, setStrategy] = useState<Strategy>()
  const starting = useRef(false)
  const [mode, setMode] = useState<Mode>('hybrid')
  const [budget, setBudget] = useState('')
  const [budgetPolicy, setBudgetPolicy] = useState<'dispatch' | 'hard'>('hard')
  const routes = useAoskRoutes(task?.budget ?? (budget.trim() ? Number(budget) : null))
  const [view, setView] = useState<View>('standard')
  const [details, setDetails] = useState(false)
  const [selected, setSelected] = useState<string[]>([])
  const [confirmCancel, setConfirmCancel] = useState(false)
  const [limit, setLimit] = useState(20)
  const [busy, setBusy] = useState<AoskRole | null>(null)
  const [trace, setTrace] = useState<Array<{ at: number; type: string; ref: string; detail: string }>>([])
  const flight = useRef<AbortController | null>(null)
  const autoBlocked = useRef(new Set<AoskRole>())
  const nextReview = useRef(0)
  const autoDispatch = useRef('')
  const anchor = useRef<HTMLButtonElement>(null)
  const handled = useRef(0)
  const actionRef = useRef<(a: Action, arg?: string) => void>(() => {})
  const lastUser = snap?.items.findLast(i => i.kind === 'user')
  // Creation consumes the current draft. A previously accepted goal is evidence
  // for supervision, never a default instruction to execute for a second time.
  const target = goal.trim() || (!text.startsWith('/') ? text.trim() : '')
  const reviewStage = task?.stages.find(s => s.state === 'awaiting_verification')
  const lock = !!task && !['cancelled', 'completed'].includes(task.state)
  const changed = (cmd: Command) => rt.command(cmd).catch(() => {})
  const run = (fn: () => void | Promise<void>) => {
    rt.setError('')
    Promise.resolve()
      .then(fn)
      .catch(e => rt.setError(e instanceof Error ? e.message : String(e)))
  }
  const numBudget = () => {
    if (!budget.trim()) return null
    if (!/^\d+$/.test(budget) || !Number.isSafeInteger(Number(budget))) throw Error(tr('aosk.budgetError'))
    return Number(budget)
  }

  async function assess(role: AoskRole, automatic = false, override?: string) {
    if (!id || !rt.ready || flight.current || !snap) return
    const name = override?.trim() || task?.spec.goal || target || (lastUser?.kind === 'user' ? lastUser.text : '')
    if (!name) throw Error(tr('aosk.needGoal'))
    const seen = automatic && (role === 'supervise' || role === 'distill') ? rt.ref.current.data.seen[role] : undefined
    const evidence = recentEvidence(snap, seen)
    if (automatic && !evidence.length) return
    const controller = new AbortController()
    flight.current = controller
    setBusy(role)
    try {
      await supervisedAssessment({
        input: { role, goal: name, evidence, language: locale === 'en-US' ? 'en' : 'zh' },
        signal: controller.signal,
        call: routes.assess,
        items: snap.items,
        roots: workspaceRoots(snap.record),
        scope: task?.id ?? 'session',
        rulesOnly: automatic && autoBlocked.current.has(role),
        current: () => rt.ref.current.data,
        write: rt.mutate,
      })
    } catch (e) {
      if (!controller.signal.aborted) {
        if (automatic) autoBlocked.current.add(role)
        throw e
      }
    } finally {
      if (flight.current === controller) {
        flight.current = null
        if (!controller.signal.aborted) setBusy(null)
      }
    }
  }

  function build(
    sessionId: string,
    name = target,
    preparedSteps = planText,
    reports = id ? rt.record.reports : draftReports,
  ) {
    if (!name) throw Error(tr('aosk.needGoal'))
    if (planText.trim() && planGoal !== name) throw Error(tr('aosk.goalMismatch'))
    const execution = execRoute.selected
    if (
      execution &&
      (execution.engine !== execRoute.binding?.engine || execution.channel !== execRoute.binding.channel)
    )
      throw Error(tr('aoskRoute.unavailable'))
    let task = createTask({
      id: crypto.randomUUID(),
      sessionId,
      goal: name,
      now: Date.now(),
      mode,
      budget: numBudget(),
      budgetPolicy,
      preference,
      strategy,
      execution: execution ?? undefined,
    })
    task.spec.contextRefs = memories.map(m => 'history:' + m.sessionId + '/' + m.taskId)
    if (optimizer.note?.kind === 'done' && optimizer.note.written === name)
      task = { ...task, spec: { ...task.spec, original: optimizer.note.previous } }
    const intent = reports.findLast(r => r.goal === name && r.role === 'intent')
    task.spec.facts = [
      ...(task.spec.facts ?? []),
      ...memories.map(m => ({
        kind: 'scope' as const,
        origin: 'history' as const,
        text: m.goal,
        ref: 'history:' + m.taskId,
      })),
      ...(intent?.entries ?? []).map((e, i) => ({
        kind: e.kind === 'risk' ? ('risk' as const) : ('soft' as const),
        origin: 'model' as const,
        text: e.text,
        ref: 'report:' + intent!.id + ':' + i,
      })),
    ]
    const stages = preparedSteps
      .split('\n')
      .map(s => s.trim())
      .filter(Boolean)
    if (stages.length && strategy !== 'direct') {
      const planned = transition(task, { type: 'adoptPlan', titles: stages }, Date.now())
      if (
        planned === task &&
        (task.stages.length !== stages.length || stages.some((v, i) => task.stages[i].title !== v))
      )
        throw Error(tr('aosk.terminal'))
      task = planned
    }
    return task
  }

  async function preview(name: string) {
    const controller = new AbortController()
    flight.current = controller
    setBusy('plan')
    try {
      const { reports, stages } = await preparePlan(
        name,
        snap,
        memories,
        locale === 'en-US' ? 'en' : 'zh',
        routes.assess,
        controller.signal,
      )
      setGoal(name)
      setPlanGoal(name)
      setPlanText(stages.join('\n'))
      if (id) await rt.mutate(r => ({ ...r, reports: [...r.reports, ...reports].slice(-128) }))
      else setDraftReports(reports)
      return { reports, stages }
    } finally {
      if (flight.current === controller) {
        flight.current = null
        if (!controller.signal.aborted) setBusy(null)
      }
    }
  }

  function invoke(action: Action, arg?: string) {
    setOpen(true)
    rt.setError('')
    switch (action) {
      case 'optimize':
        if (text.trim() && !text.startsWith('/')) optimizer.start()
        break
      case 'plan':
        setDetails(true)
        run(async () => {
          const name = arg?.trim() || target
          if (!name || busy || flight.current) throw Error(tr(!name ? 'aosk.needGoal' : 'aosk.busy'))
          await preview(name)
        })
        break
      case 'orchestrate':
        run(async () => {
          if (session && !id) throw Error(tr('aosk.remote'))
          if (id && !rt.ready) throw Error(tr('aosk.session'))
          if (lock) {
            await rt.dispatch()
            return
          }
          if (starting.current) return
          const name = arg?.trim() || target
          if (!name) throw Error(tr('aosk.needGoal'))
          if (planText.trim() && name !== planGoal) throw Error(tr('aosk.goalMismatch'))
          starting.current = true
          try {
            // Plain requests use a single native turn. Conduct an independent planning
            // pass for complex unplanned goals only when the selected budget allows it.
            const complex = planCandidates(specification(name), numBudget(), preference).length > 1
            const previewed =
              complex && !planGoal && numBudget() === null && strategy !== 'direct' ? await preview(name) : null
            if (previewed && mode !== 'automatic') {
              setDetails(true)
              return
            }
            const steps = previewed?.stages.join('\n') ?? planText
            const reports = previewed?.reports ?? (id ? rt.ref.current.data.reports : draftReports)
            await withDraft(name, async compose => {
              const bound = async (t: Task) =>
                t.stages.length > 1 || t.mode === 'automatic'
                  ? await routes.bind(locale === 'en-US' ? 'en' : 'zh')
                  : undefined
              if (id) {
                const draft = build(id, name, steps, reports)
                await rt.dispatch(draft, compose, await bound(draft))
              } else
                await live.submit(name, undefined, [], [], async created => {
                  const draft = build(created, name, steps, reports)
                  await startCreated(draft, reports, compose, await bound(draft))
                })
            })
            setGoal(value => (value.trim() === name ? '' : value))
            setPlanText('')
            setPlanGoal('')
          } finally {
            starting.current = false
          }
        })
        break
      case 'supervise':
      case 'distill':
        autoBlocked.current.delete(action)
        run(async () => {
          const enabling = !rt.ref.current.data[action]
          const bound = enabling ? await routes.bind(locale === 'en-US' ? 'en' : 'zh') : undefined
          await rt.mutate(r => ({ ...r, [action]: enabling, ...(bound ? { backgroundRoutes: bound } : {}) }))
        })
        break
      case 'review':
        run(() => assess('review'))
        break
      case 'budget':
        setDetails(true)
        if (arg)
          run(async () => {
            if (!/^\d+$/.test(arg) || !Number.isSafeInteger(Number(arg))) throw Error(tr('aosk.budgetError'))
            await rt.command({ type: 'budget', tokens: Number(arg), policy: budgetPolicy })
          })
        break
      case 'verify':
        setDetails(true)
        break
      case 'trace':
        setView('full')
        setDetails(true)
        break
      case 'replan':
        setDetails(true)
        if (arg) void changed({ type: 'replan', goal: arg })
        break
      case 'cancel':
        setConfirmCancel(true)
        break
      default:
        void changed({ type: action })
    }
  }
  actionRef.current = invoke
  useEffect(() => {
    if (request && request.seq !== handled.current) {
      handled.current = request.seq
      actionRef.current(request.action, request.argument)
    }
  }, [request])
  useEffect(
    () => () => {
      flight.current?.abort()
    },
    [],
  )
  useEffect(() => {
    if (snap && rt.ready) rt.reconcile(snap)
  }, [snap, rt.record, rt.ready]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!task) return
    setMode(task.mode)
    setBudget(task.budget === null ? '' : String(task.budget))
    setBudgetPolicy(task.budgetPolicy ?? 'dispatch')
  }, [task?.mode, task?.budget, task?.budgetPolicy]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    setSelected([])
  }, [reviewStage?.id])
  useEffect(() => {
    if (id) publishProjection(id, view, rt.record)
  }, [id, view, rt.record])
  useEffect(() => {
    const show = (evt: Event) => {
      if ((evt as CustomEvent).detail === id) setView('standard')
    }
    window.addEventListener('pixelsky:aosk-standard', show)
    return () => {
      window.removeEventListener('pixelsky:aosk-standard', show)
      if (id) clearProjection(id)
    }
  }, [id])
  const latest = useRef({ assess, run, rt, snap, task })
  latest.current = { assess, run, rt, snap, task }
  useEffect(() => {
    if (!rt.ready || (!rt.record.supervise && !rt.record.distill)) return
    const poll = () => {
      const { rt, snap, assess, run } = latest.current
      if (!snap || flight.current || Date.now() < nextReview.current) return
      for (const role of ['supervise', 'distill'] as const) {
        if (!rt.record[role] || (autoBlocked.current.has(role) && role === 'distill')) continue
        const rows = recentEvidence(snap, rt.record.seen[role])
        if (!rows.length || (snap.turnId && rows.length < 4 && !(role === 'supervise' ? hasReviewTrigger(snap.items, rows, workspaceRoots(snap.record)) : rows.some(r => r.kind !== 'public')))) continue
        nextReview.current = Date.now() + 6000
        run(() => assess(role, true))
        break
      }
    }
    const timer = setInterval(poll, 2000)
    poll()
    return () => clearInterval(timer)
  }, [rt.ready, rt.record.supervise, rt.record.distill])
  useEffect(() => {
    if (
      !rt.ready ||
      !snap ||
      !task ||
      !reviewStage ||
      task.mode !== 'automatic' ||
      task.state !== 'awaiting_verification' ||
      task.budget != null ||
      snap.turnId ||
      snap.pending.length ||
      busy ||
      rt.error ||
      !exactChecks(reviewStage, snap.items).length
    )
      return
    const signature = JSON.stringify([task.id, task.revision, reviewStage.id, reviewStage.turnId, reviewStage.attempt])
    if (rt.record.autoReviewKey === signature) return
    let reserved = false
    run(() =>
      rt
        .mutate(r => {
          const same =
            r.task?.id === task.id &&
            r.task.revision === task.revision &&
            r.task.mode === 'automatic' &&
            r.task.stages.some(
              s => s.id === reviewStage.id && s.state === 'awaiting_verification' && s.turnId === reviewStage.turnId,
            )
          reserved = !!same && r.autoReviewKey !== signature
          return reserved ? { ...r, autoReviewKey: signature } : r
        })
        .then(async () => {
          if (reserved && rt.ref.current.data.autoReviewKey === signature && !flight.current)
            await latest.current.assess('review')
        }),
    )
  }, [rt.ready, snap, task, reviewStage, busy, rt.error, rt.record.autoReviewKey]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const stage = task && nextStage(task)
    if (
      !stage ||
      !task ||
      task.mode === 'staged' ||
      !task.stages.some(s => s.state === 'verified') ||
      live.running ||
      live.queue.length ||
      busy ||
      rt.error
    )
      return
    const signature = `${task.id}/${stage.id}/${stage.attempt}/${task.events.length}`
    if (autoDispatch.current === signature) return
    autoDispatch.current = signature
    run(() => rt.dispatch())
  }, [task, live.running, live.queue.length, busy, rt.error]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!open || !details || view !== 'full' || !id || !window.pixelsky) return
    let alive = true
    const refresh = () =>
      window
        .pixelsky!.aosk.trace(id)
        .then(v => {
          if (alive) setTrace(v)
        })
        .catch(e => {
          if (alive) rt.setError(String(e))
        })
    void refresh()
    const timer = setInterval(() => void refresh(), 3000)
    return () => {
      alive = false
      clearInterval(timer)
    }
  }, [open, details, view, id]) // eslint-disable-line react-hooks/exhaustive-deps
  return {
    session,
    id,
    open,
    setOpen,
    snap,
    rt,
    task,
    routes,
    execRoute,
    goal,
    setGoal,
    draftReports,
    planText,
    setPlanText,
    memories,
    setMemories,
    planGoal,
    preference,
    setPreference,
    strategy,
    setStrategy,
    mode,
    setMode,
    budget,
    setBudget,
    budgetPolicy,
    setBudgetPolicy,
    view,
    setView,
    details,
    setDetails,
    selected,
    setSelected,
    confirmCancel,
    setConfirmCancel,
    limit,
    setLimit,
    busy,
    trace,
    flight,
    anchor,
    target,
    reviewStage,
    lock,
    changed,
    run,
    numBudget,
    build,
    assess,
    invoke,
  }
}
