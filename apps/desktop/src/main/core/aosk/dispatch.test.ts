import { describe, expect, it, vi } from 'vitest'
import type { EngineHost } from '@pixelsky/engine'
import { createTask, transition } from '../../../shared/aosk'
import { AoskDispatcher } from './dispatch'

function fixture() {
  const sessionId = 'session'
  const cwd = process.cwd()
  const draft = createTask({ id: 'task', sessionId, goal: 'Report the current version', now: 0 })
  const stageId = draft.stages[0].id
  const task = transition(draft, { type: 'dispatch', stageId }, 1)
  const data = { task, activeDispatch: { id: 'message', stageId } }
  const host = {
    executionRecord: () => ({
      cwd,
      engine: 'codex',
      model: 'default',
      effort: 'medium',
      provider: null,
      platform: null,
    }),
    engineCatalog: vi.fn(async () => ({ models: [{ id: 'small', efforts: ['low'], isDefault: false }] })),
    prepare: vi.fn(),
    openSession: vi.fn(() => ({ snapshot: { pending: [], queue: [], tasks: [], subagents: [], state: 'idle' } })),
    sessions: vi.fn(() => [] as unknown[]),
    send: vi.fn(async () => ({ queueId: 'message', status: 'queued' })),
  }
  const input = { text: draft.spec.goal, clientMessageId: 'message' }
  const send = () => new AoskDispatcher().send(host as unknown as EngineHost, sessionId, data, input)
  return { host, send, input, data, cwd }
}
describe('AOSK host admission', () => {
  it.each([
    { background: 1 },
    { tasks: [{ id: 'job', kind: 'local_bash' }] },
    { subagents: [{ id: 'a', background: true, status: 'running' }] },
  ])('blocks a new stage while its own previous turn has background work', async signals => {
    const f = fixture()
    const s = f.host.openSession()
    Object.assign(s.snapshot, signals)
    f.host.openSession.mockReturnValue(s)
    await expect(f.send()).rejects.toThrow('pending work')
    expect(f.host.send).not.toHaveBeenCalled()
  })
  it('queues a pinned stage on the same account, using catalog-supported settings', async () => {
    const f = fixture()
    f.data.task.stages[0].execution = { engine: 'codex', channel: 'self', model: 'small', effort: 'low' }
    await f.send()
    expect(f.host.send).toHaveBeenCalledWith('session', {
      ...f.input,
      settings: {
        engine: 'codex',
        platform: null,
        provider: null,
        model: 'small',
        effort: 'low',
      },
    })
    expect(f.host.executionRecord().model).toBe('default')
  })
  it('dispatches the claimed attempt through the session and never overrides its permission or model', async () => {
    const f = fixture()
    Object.assign(f.input, { settings: { engine: 'different' }, permissionMode: 'full' })
    await f.send()
    expect(f.host.send).toHaveBeenCalledWith('session', { text: f.input.text, clientMessageId: 'message' })
  })
  it('stops before dispatch if another agent has overlapping active work', async () => {
    const f = fixture()
    f.host.sessions.mockReturnValue([{ state: 'running', record: { id: 'other', cwd: f.cwd + '/sub' } }])
    await expect(f.send()).rejects.toThrow('Workspace is in use')
    expect(f.host.send).not.toHaveBeenCalled()
  })
  it('enforces exhausted budgets, paused tasks and stale attempt IDs', async () => {
    const f = fixture()
    f.data.task.budget = 0
    await expect(f.send()).rejects.toThrow('budget')
    f.data.task.budget = null
    f.data.task.state = 'paused'
    await expect(f.send()).rejects.toThrow('AOSK_REJECTED')
    f.data.task.state = 'running'
    f.input.clientMessageId = 'old'
    await expect(f.send()).rejects.toThrow('AOSK_REJECTED')
    expect(f.host.send).not.toHaveBeenCalled()
  })
  it('rejects a hard cap before making an unbounded native agent request', async () => {
    const f = fixture()
    f.data.task.budget = 4000
    f.data.task.budgetPolicy = 'hard'
    await expect(f.send()).rejects.toThrow('pre-billing')
    expect(f.host.send).not.toHaveBeenCalled()
  })
})
