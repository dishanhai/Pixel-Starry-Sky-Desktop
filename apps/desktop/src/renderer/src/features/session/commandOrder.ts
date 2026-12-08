import type { SkillCommand } from '@pixelsky/protocol'
import type { AppCommand } from '@/features/resume/useResumeCommand'
import type { PromptCommand } from '@/features/extpacks/prompts/usePromptCommands'

export type ComposerCommand = SkillCommand | AppCommand | PromptCommand

/** Keep the engine order, skip aliases when the engine actually implements the builtin. */
export function composerCommands(
  native: readonly SkillCommand[],
  app: readonly AppCommand[],
  prompts: readonly PromptCommand[],
): ComposerCommand[] {
  const builtin = new Set(native.filter(c => c.source === 'engine' && c.builtin && c.invocation !== 'skill').map(c => c.name))
  const local = app.filter(c => !builtin.has(c.name))
  const reserved = new Set(local.map(c => c.name))
  const seen = new Set<string>()
  const available = native.filter(c => c.invocation === 'skill' || !reserved.has(c.name))
  return [
    ...available.filter(c => c.source === 'engine'),
    ...available.filter(c => c.source === 'configured'),
    ...local,
    ...prompts,
  ].filter(c => {
    const key = (c.invocation === 'skill' ? '$' : '/') + c.name
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
}
