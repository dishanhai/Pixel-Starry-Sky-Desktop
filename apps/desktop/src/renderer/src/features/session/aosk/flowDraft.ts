import type {
  AgentMember,
  Channel,
  ChannelMember,
  FlowAction,
  FlowBrief,
  FlowStepInput,
} from '../../../../../shared/types/channels'
import type { Task } from '../../../../../shared/aosk'
import { assignSteps } from '@/features/channels/startPlan'
import { tr } from '@/i18n/core'

export function localAgents(channel: Channel, members: readonly ChannelMember[], projectId: string): AgentMember[] {
  if (channel.scope !== 'local' || channel.archivedAt) return []
  return members.filter(
    (m): m is AgentMember =>
      m.kind === 'agent' &&
      channel.memberIds.includes(m.id) &&
      m.machineId === 'local' &&
      m.config?.projectId === projectId &&
      m.config.machineId === 'local' &&
      !m.warning,
  )
}

/** Native limits are checked before handing off, so a truncated instruction cannot reach an agent. */
export function channelDraft(
  task: Task,
  channel: Channel,
  members: readonly ChannelMember[],
  projectId: string,
  picked: string[],
): Extract<FlowAction, { type: 'create' }> {
  const eligible = localAgents(channel, members, projectId)
  if (
    picked.length < 2 ||
    new Set(picked).size !== picked.length ||
    picked.some(id => !eligible.some(m => m.id === id))
  )
    throw Error(tr('aoskPlan.eligible'))
  if (task.budget !== null) throw Error(tr('aoskPlan.tokenLimit'))
  if (task.stages.some(s => s.attempt || s.state !== 'pending')) throw Error(tr('aoskPlan.started'))
  if (task.stages.some(s => s.execution)) throw Error(tr('aoskPlan.flowRoute'))
  const steps: FlowStepInput[] = []
  const last = new Map<string, string>()
  const facts: FlowBrief['facts'] = []
  const addFact = (k: string, text: string) => {
    for (let pos = 0; pos < text.length; pos += 500) facts.push({ k, v: text.slice(pos, pos + 500), by: 'you' })
  }
  const goal = task.spec.instruction
  addFact(tr('aoskPlan.goalRest'), goal.slice(500))
  for (const stage of task.stages) {
    const title = stage.title.slice(0, 200)
    if (title !== stage.title) addFact(stage.id, stage.title)
    const acceptance = stage.acceptance.filter(s => s !== stage.title)
    if (acceptance.length) addFact(stage.id + ' · ' + tr('aosk.verify'), acceptance.join('\n'))
    if (stage.resources?.length) addFact(stage.id + ' · ' + tr('aoskPlan.resources'), stage.resources.join('\n'))
    steps.push({
      id: stage.id,
      title,
      kind: 'work',
      deps: stage.dependsOn.map(id => last.get(id) ?? id),
      memberId: '',
      gate: task.mode === 'staged',
    })
    if (stage.requireReview) {
      const id = stage.id + '-review'
      steps.push({
        id,
        target: stage.id,
        title: tr('aosk.review') + ' ' + stage.id,
        kind: 'review',
        deps: [stage.id],
        memberId: '',
        gate: task.mode !== 'automatic',
      })
      last.set(stage.id, id)
    }
  }
  if (steps.length > 9 || facts.length > 20) throw Error(tr('aoskPlan.flowSize'))
  if (steps.length < 2) throw Error(tr('aoskPlan.multiple'))
  const assigned = assignSteps(steps, picked)
  return {
    type: 'create',
    title: task.spec.goal.slice(0, 60),
    steps: assigned.map(s => ({ ...s.step, memberId: s.to! })),
    isolate: true,
    brief: { goal: goal.slice(0, 500), facts, open: [] },
  }
}
