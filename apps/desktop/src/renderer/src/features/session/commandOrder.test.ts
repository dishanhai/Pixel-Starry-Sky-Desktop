import { describe, expect, it } from 'vitest'
import type { SkillCommand } from '@pixelsky/protocol'
import type { AppCommand } from '@/features/resume/useResumeCommand'
import type { PromptCommand } from '@/features/extpacks/prompts/usePromptCommands'
import { composerCommands } from './commandOrder'

const n = (name: string, builtin = true, invocation: SkillCommand['invocation'] = 'slash'): SkillCommand =>
  ({ name, builtin, invocation, description: name, source: 'engine' })
const a = (name: string): AppCommand => ({ name, invocation: 'app', source: 'app', description: name })
const p = { name: 'diagnose', invocation: 'prompt' } as PromptCommand
describe('composer command ordering', () => {
  it('preserves Codex order, then local commands and then prompt templates', () => {
    expect(composerCommands([n('compact'), n('goal'), n('model')], [a('model'), a('new')], [p]).map(c => [c.name, c.invocation]))
      .toEqual([['compact', 'slash'], ['goal', 'slash'], ['model', 'slash'], ['new', 'app'], ['diagnose', 'prompt']])
  })
  it('keeps typed app commands aligned with the menu without shadowing a named skill', () => {
    expect(composerCommands([n('plan', false), n('plan', false, 'skill')], [a('plan')], []).map(c => c.invocation))
      .toEqual(['skill', 'app'])
  })
})
