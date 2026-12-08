import { expect, it } from 'vitest'
import type { EngineModel } from '@pixelsky/protocol'
import { createTask, transition } from './kernel'
import { isTask } from './storage'
import { executionSettings, recommendExecution } from './execution'

const record = { engine: 'codex' as const, model: 'normal', effort: 'medium' as const, platform: null, provider: null }
const current = { engine: record.engine, model: record.model, effort: record.effort, channel: 'self' }
const catalog: EngineModel[] = [
  {
    id: 'normal',
    label: 'Normal',
    efforts: ['medium', 'high'],
    defaultEffort: 'medium',
    inputModalities: ['text'],
    isDefault: true,
  },
  {
    id: 'model-mini',
    label: 'Economical',
    efforts: ['low', 'medium'],
    defaultEffort: 'low',
    inputModalities: ['text'],
    isDefault: false,
  },
]
it('selects only present models and advertised effort levels; runtime flags have precedence for the current model', () => {
  const economy = recommendExecution(current, catalog, undefined, 'economy')
  expect(economy).toMatchObject({ model: 'model-mini', effort: 'low' })
  expect(executionSettings(economy, record, catalog)).toEqual({ ...record, model: 'model-mini', effort: 'low' })
  const flags = { efforts: { model: 'normal', efforts: ['medium' as const] } }
  expect(recommendExecution(current, catalog, flags, 'quality').effort).toBe('medium')
  expect(() => executionSettings({ ...current, effort: 'high' }, record, catalog, flags)).toThrow()
  expect(record.model).toBe('normal')
  expect(executionSettings(undefined, record, catalog)).toBeUndefined()
})
it('rejects a removed model, a pending change of agent, or a stale channel; gateway settings are bound to the session', () => {
  const pin = { ...current, model: 'model-mini', effort: null }
  expect(() => executionSettings(pin, record, [])).toThrow()
  expect(() => executionSettings(pin, { ...record, nextEngine: 'pixel' }, catalog)).toThrow()
  for (const changed of [{ platform: { groupId: '12', account: 'fixture' } }, { provider: { id: 'local-fixture' } }])
    expect(() => executionSettings(pin, { ...record, ...changed }, catalog)).toThrow()
  const platform = { ...record, platform: { groupId: '12', account: 'fixture' } }
  const fixed = { ...current, channel: 'platform:12', effort: null }
  expect(executionSettings(fixed, platform, [])).toMatchObject({ platform: platform.platform, model: 'normal' })
  expect(() => executionSettings({ ...fixed, model: 'model-mini' }, platform, catalog)).toThrow()
})
it('persists the stage pin, tracks it in plan history and rejects invalid serialized effort', () => {
  const task = createTask({ id: 't', sessionId: 's', goal: 'task', now: 1 })
  const changed = transition(
    task,
    {
      type: 'editPlan',
      revision: task.revision,
      edit: { op: 'execution', stageId: task.stages[0].id, route: current },
    },
    2,
  )
  const saved = JSON.parse(JSON.stringify(changed))
  expect(saved.plans.at(-1).stages[0].execution).toEqual(current)
  expect(isTask(saved)).toBe(true)
  saved.stages[0].execution.effort = 'invented'
  expect(isTask(saved)).toBe(false)
})


it('allows another model in the same authorized gateway without inventing reasoning efforts', () => {
  const provider = { ...record, provider: { id: 'test' } }
  const pin = { ...current, channel: 'custom:test', model: 'another', effort: null }
  const available = [{ id: 'another', efforts: [] }]
  expect(executionSettings(pin, provider, [], undefined, available)).toMatchObject({ model: 'another', provider: provider.provider })
  expect(() => executionSettings({ ...pin, effort: 'high' }, provider, [], undefined, available)).toThrow('reasoning effort')
  expect(() => executionSettings(pin, provider, [])).toThrow('no longer available')
})
