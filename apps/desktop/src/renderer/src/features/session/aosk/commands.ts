import { tr } from '@/i18n/core'
import type { AppCommand } from '@/features/resume/useResumeCommand'

/** Namespaced aliases preserve provider commands, particularly /plan, /resume and /review. */
export const actions = [
  'optimize',
  'plan',
  'orchestrate',
  'supervise',
  'distill',
  'replan',
  'checkpoint',
  'review',
  'verify',
  'pause',
  'resume',
  'cancel',
  'trace',
  'budget',
] as const
export type Action = (typeof actions)[number]

export function monitorCommands(existing: readonly { name: string }[]): AppCommand[] {
  const taken = new Set(existing.map(c => c.name))
  return actions.map(action => {
    let name = taken.has(action) || ['resume', 'plan', 'review'].includes(action) ? 'aosk-' + action : action
    while (taken.has(name)) name = 'aosk-' + name
    return { aosk: action, name, invocation: 'app', source: 'app', group: 'view', description: tr(`aosk.${action}`) }
  })
}
export function monitorAction(name: string, commands: readonly AppCommand[]): Action | undefined {
  return commands.find(c => c.name === name)?.aosk
}
