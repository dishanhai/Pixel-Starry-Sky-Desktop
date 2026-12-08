import { plan, planCandidates, planVersion, specification, stageAcceptance } from './planning'
import { editStages } from './editPlan'
import type { Command, CreateTask, Stage, Task, TaskState } from './types'

function validBudget(tokens: number | null): boolean {
  return tokens === null || (Number.isSafeInteger(tokens) && tokens >= 0)
}

export function createTask({
  id,
  sessionId,
  goal,
  now,
  mode = 'hybrid',
  budget = null,
  budgetPolicy,
  preference = 'balanced',
  strategy,
  execution,
}: CreateTask): Task {
  if (!id || !sessionId || !validBudget(budget)) throw new Error('任务标识、会话或预算无效')
  const spec = specification(goal)
  const candidates = planCandidates(spec, budget, preference)
  const chosen = candidates.find(c => c.strategy === strategy) ?? candidates[0]
  const task: Task = {
    schemaVersion: 1,
    id,
    sessionId,
    spec,
    revision: 1,
    mode,
    preference,
    budget,
    ...(budgetPolicy ? { budgetPolicy } : {}),
    spent: null,
    usageByTurn: {},
    state: 'ready',
    stages: plan(spec, 1, [], chosen.strategy),
    events: [{ seq: 1, at: now, type: 'created' }],
    checkpoints: [],
    plans: [],
  }
  if (execution) task.stages = task.stages.map(s => ({ ...s, execution }))
  task.plans.push(planVersion(task))
  return task
}

function projectedState(stages: Stage[]): TaskState {
  if (stages.some(s => s.state === 'running')) return 'running'
  if (stages.some(s => s.state === 'failed')) return 'failed'
  if (stages.some(s => s.state === 'awaiting_verification')) return 'awaiting_verification'
  return stages.every(s => s.state === 'verified') ? 'completed' : 'ready'
}

export function nextStage(task: Task): Stage | undefined {
  if (task.state !== 'ready' || (task.budget !== null && (task.spent ?? 0) >= task.budget)) return
  const verified = new Set(task.stages.filter(s => s.state === 'verified').map(s => s.id))
  let next: Stage | undefined
  for (const stage of task.stages) {
    if (
      stage.state === 'pending' &&
      stage.dependsOn.every(id => verified.has(id)) &&
      (!next || (stage.priority ?? 0) > (next.priority ?? 0))
    )
      next = stage
  }
  return next
}

/** Only accepted changes produce events. Pause is a scheduler fence, never a process receipt. */
export function transition(task: Task, command: Command, now: number): Task {
  const stage = 'stageId' in command ? task.stages.find(s => s.id === command.stageId) : undefined
  let next = task
  const updateStage = (s: Stage, change: Partial<Stage>) => {
    const stages = task.stages.map(item => (item === s ? { ...s, ...change } : item))
    next = {
      ...task,
      stages,
      state: task.state === 'paused' || task.state === 'cancelled' ? task.state : projectedState(stages),
    }
  }
  if (
    task.state === 'completed' ||
    (task.state === 'cancelled' && !['bind', 'finish', 'dispatchRejected'].includes(command.type))
  )
    return task
  switch (command.type) {
    case 'pause':
      if (task.state !== 'paused') next = { ...task, state: 'paused' }
      break
    case 'resume':
      if (task.state === 'paused') next = { ...task, state: projectedState(task.stages) }
      break
    case 'cancel':
      next = { ...task, state: 'cancelled' }
      break
    case 'budget':
      if (
        (task.budget !== command.tokens || (command.policy && command.policy !== task.budgetPolicy)) &&
        validBudget(command.tokens)
      )
        next = { ...task, budget: command.tokens, budgetPolicy: command.policy ?? task.budgetPolicy }
      break
    case 'mode':
      if (task.mode !== command.mode && ['hybrid', 'staged', 'automatic'].includes(command.mode))
        next = { ...task, mode: command.mode }
      break
    case 'dispatch':
      if (!stage || nextStage(task) !== stage) break
      if (command.turnId && task.events.some(e => e.turnId === command.turnId)) break
      updateStage(stage, { state: 'running', attempt: stage.attempt + 1, turnId: command.turnId || null, evidence: [] })
      break
    case 'bind':
      if (
        stage?.state === 'running' &&
        !stage.turnId &&
        command.turnId &&
        !task.events.some(e => e.turnId === command.turnId)
      )
        updateStage(stage, { turnId: command.turnId })
      break
    case 'dispatchRejected':
      if (stage?.state === 'running' && stage.turnId === null) updateStage(stage, { state: 'failed', spent: 0 })
      break
    case 'finish':
      if (stage?.state !== 'running' || !stage.turnId || stage.turnId !== command.turnId) break
      updateStage(stage, {
        state: command.outcome === 'completed' ? 'awaiting_verification' : 'failed',
        evidence: [...new Set(command.evidence.filter(Boolean))],
      })
      if (command.tokens !== undefined && validBudget(command.tokens)) {
        const usageByTurn = { ...task.usageByTurn, [command.turnId]: command.tokens }
        next = {
          ...next,
          usageByTurn,
          spent: Object.values(usageByTurn).reduce((sum, value) => sum + value, 0),
          stages: next.stages.map(s => (s.id === stage.id ? { ...s, spent: command.tokens ?? null } : s)),
        }
      }
      break
    case 'reviewReceipt':
      if (
        stage?.state === 'awaiting_verification' &&
        command.reportId &&
        command.callId?.trim() &&
        command.evidence.length &&
        command.evidence.every(ref => stage.evidence.includes(ref)) &&
        stage.review?.reportId !== command.reportId
      )
        updateStage(stage, { review: { model: command.model, callId: command.callId, reportId: command.reportId, evidence: command.evidence } })
      break
    case 'verify':
      if (
        stage?.state !== 'awaiting_verification' ||
        (stage.requireReview && !stage.review) ||
        !command.evidence.length ||
        !command.evidence.every(ref => stage.evidence.includes(ref))
      )
        break
      updateStage(stage, { state: 'verified', evidence: [...new Set(command.evidence)] })
      if (next.state === 'ready' && task.mode === 'staged') next = { ...next, state: 'paused' }
      break
    case 'retry': {
      const failed = task.stages.find(s => s.state === 'failed')
      if (failed && task.state === 'failed')
        updateStage(failed, { state: 'pending', turnId: null, spent: null, evidence: [] })
      break
    }
    case 'preference':
      if (['balanced', 'economy', 'quality'].includes(command.preference) && task.preference !== command.preference)
        next = { ...task, preference: command.preference }
      break
    case 'selectPlan': {
      if (
        task.stages.some(s => s.attempt > 0) ||
        !planCandidates(task.spec, task.budget, task.preference).some(c => c.strategy === command.strategy)
      )
        break
      const revision = task.revision + 1
      const stages = plan(task.spec, revision, [], command.strategy)
      for (const s of stages) {
        const previous = task.stages.find(p => p.title === s.title)
        if (previous?.execution) s.execution = previous.execution
      }
      if (
        stages.length === task.stages.length &&
        stages.every((s, i) => s.title === task.stages[i].title && s.requireReview === task.stages[i].requireReview)
      )
        break
      next = { ...task, revision, stages }
      next.plans = [...task.plans, planVersion(next)]
      break
    }
    case 'editPlan': {
      if (command.revision !== task.revision) break
      const revision = task.revision + 1
      const stages = editStages(task.stages, revision, command.edit)
      if (stages === task.stages) break
      next = { ...task, revision, stages, state: task.state === 'paused' ? 'paused' : projectedState(stages) }
      next.plans = [...task.plans, planVersion(next)]
      break
    }
    case 'adoptPlan': {
      if (task.stages.some(s => s.attempt) || !command.titles.length || command.titles.length > 32) break
      const titles = command.titles.map(t => t.trim())
      if (
        titles.some(t => !t || t.length > 20000) ||
        (titles.length === task.stages.length && titles.every((t, i) => t === task.stages[i].title))
      )
        break
      // An explicitly selected route or resource assignment belongs to its stage.
      // Replacing such a plan requires editing those assignments rather than dropping them.
      if (task.stages.some(s => s.execution || s.resources?.length || s.priority)) break
      const revision = task.revision + 1
      const reviewed = task.stages.some(s => s.requireReview)
      const acceptance = stageAcceptance(task.spec, titles)
      const stages: Stage[] = titles.map((title, i) => ({
        id: `p${revision}-s${i + 1}`,
        title,
        dependsOn: i ? [`p${revision}-s${i}`] : [],
        acceptance: acceptance[i],
        state: 'pending',
        attempt: 0,
        turnId: null,
        evidence: [],
        spent: null,
        ...(reviewed && i === titles.length - 1 ? { requireReview: true } : {}),
      }))
      next = { ...task, revision, stages }
      next.plans = [...task.plans, planVersion(next)]
      break
    }
    case 'replan': {
      if (
        command.goal.trim() === task.spec.goal ||
        !command.goal.trim() ||
        task.stages.some(s => s.state === 'running' || s.state === 'awaiting_verification')
      )
        break
      const spec = { ...specification(command.goal), original: task.spec.original }
      const revision = task.revision + 1
      const stages = plan(
        spec,
        revision,
        task.stages.filter(s => s.state === 'verified'),
        planCandidates(spec, task.budget, task.preference)[0].strategy,
      )
      next = { ...task, spec, revision, stages, state: task.state === 'paused' ? 'paused' : projectedState(stages) }
      next.plans = [...task.plans, planVersion(next)]
      break
    }
    case 'checkpoint': {
      if (task.events.at(-1)?.type === 'checkpoint') break
      const eventSeq = task.events.length + 1
      const checkpoint = {
        id: `cp-${eventSeq}`,
        at: now,
        eventSeq,
        revision: task.revision,
        goal: task.spec.goal,
        stages: task.stages,
      }
      next = { ...task, checkpoints: [...task.checkpoints, checkpoint] }
      break
    }
    case 'restore': {
      const cp = task.checkpoints.find(c => c.id === command.checkpointId)
      // A logical restore cannot undo a dispatch, its external effects, or a subsequent acceptance.
      if (
        !cp ||
        cp.stages.some(s => s.state === 'running') ||
        task.events.slice(cp.eventSeq).some(e => ['dispatch', 'bind', 'finish', 'verify', 'restore'].includes(e.type))
      )
        break
      const spec = { ...specification(cp.goal), original: task.spec.original }
      next = { ...task, stages: cp.stages, spec, revision: task.revision + 1, state: 'paused' }
      next.plans = [...task.plans, planVersion(next)]
      break
    }
  }
  if (next === task) return task
  return {
    ...next,
    events: [
      ...task.events,
      {
        seq: task.events.length + 1,
        at: now,
        type: command.type,
        ...(stage ? { stageId: stage.id } : {}),
        ...('evidence' in command ? { evidence: [...command.evidence] } : {}),
        ...('turnId' in command && command.turnId ? { turnId: command.turnId } : {}),
      },
    ],
  }
}
