import { afterEach, describe, expect, it, vi } from 'vitest'
import { createTask } from '../../../../../shared/aosk'
import { monitorAction, monitorCommands } from './commands'
import { publicEvidence, recentEvidence } from './evidence'
import type { SessionSnapshot } from '@pixelsky/protocol'
import { startCreated } from './startTask'

afterEach(() => vi.unstubAllGlobals())

describe('AOSK composer integration', () => {
  it('drains incremental evidence in chronological batches without skipping a burst', () => {
    const snap = {
      items: Array.from({ length: 51 }, (_, n) => ({
        kind: 'assistant',
        id: String(n),
        text: 'row' + n,
        status: 'completed',
      })),
    } as SessionSnapshot
    const first = recentEvidence(snap, '0')
    const second = recentEvidence(snap, first.at(-1)?.id)
    expect(first.map(r => r.id)).toEqual(Array.from({ length: 20 }, (_, i) => String(i + 1)))
    expect(second.at(0)?.id).toBe('21')
    expect(recentEvidence(snap).at(-1)?.id).toBe('50')
  })
  it('preserves native commands and distinct AOSK aliases', () => {
    const commands = monitorCommands([{ name: 'resume' }, { name: 'plan' }, { name: 'verify' }])
    expect(monitorAction('resume', commands)).toBeUndefined()
    expect(monitorAction('aosk-resume', commands)).toBe('resume')
    expect(monitorAction('aosk-plan', commands)).toBe('plan')
    expect(monitorAction('verify', commands)).toBeUndefined()
    expect(monitorAction('aosk-verify', commands)).toBe('verify')
    const collision = monitorCommands([{ name: 'aosk-plan' }])
    expect(monitorAction('aosk-plan', collision)).toBeUndefined()
    expect(monitorAction('aosk-aosk-plan', collision)).toBe('plan')
  })
  it('omits reasoning, unfinished commands and unavailable exit codes from verification', () => {
    expect(publicEvidence({ kind: 'reasoning', id: 'r', text: 'internal', status: 'completed' })).toBeNull()
    const cmd = {
      kind: 'command' as const,
      id: 'c',
      command: 'npm test',
      description: null,
      output: '',
      exitCode: null,
    }
    expect(publicEvidence({ ...cmd, status: 'running' })).toBeNull()
    expect(publicEvidence({ ...cmd, status: 'completed' })?.kind).toBe('public')
    expect(publicEvidence({ ...cmd, status: 'failed', exitCode: 1 })?.kind).toBe('toolFailed')
  })
  it('persists the first stage and stable client ID before sending from the welcome screen', async () => {
    const save = vi.fn().mockResolvedValue(8)
    const dispatch = vi.fn().mockResolvedValue({ status: 'accepted' })
    vi.stubGlobal('window', { pixelsky: { aosk: { save, dispatch } } })
    const task = createTask({ sessionId: 's', id: 't', goal: 'Build', now: 1 })
    await startCreated(task, [])
    const record = save.mock.calls[0][1]
    expect(record.task.state).toBe('running')
    expect(dispatch).toHaveBeenCalledWith('s', { text: 'Build', clientMessageId: record.activeDispatch.id }, 8)
    expect(save.mock.invocationCallOrder[0]).toBeLessThan(dispatch.mock.invocationCallOrder[0])
  })
  it.each([
    ['AOSK_REJECTED: locked', 2],
    ['socket disconnected', 1],
  ])('reconciles only definite pre-dispatch failures (%s)', async (message, expectedWrites) => {
    const save = vi.fn().mockResolvedValue(1)
    const dispatch = vi.fn().mockRejectedValue(Error(String(message)))
    vi.stubGlobal('window', { pixelsky: { aosk: { save, dispatch } } })
    await expect(startCreated(createTask({ sessionId: 's', id: 't', goal: 'Build', now: 1 }), [])).rejects.toThrow(
      String(message),
    )
    expect(save).toHaveBeenCalledTimes(expectedWrites as number)
    if (expectedWrites === 2)
      expect(save.mock.calls[1][1]).toMatchObject({ activeDispatch: null, task: { state: 'failed' } })
  })

  it('sends first-stage annotations and files only in the actual engine message', async () => {
    const save = vi.fn().mockResolvedValue(1)
    const dispatch = vi.fn().mockResolvedValue({ status: 'accepted' })
    vi.stubGlobal('window', { pixelsky: { aosk: { save, dispatch } } })
    const file = {
      id: 'file',
      name: 'spec.txt',
      text: 'attached content',
      bytes: 16,
      lines: 1,
      encoding: 'utf-8' as const,
    }
    await startCreated(createTask({ sessionId: 's', id: 't', goal: 'Build', now: 1 }), [], text => ({
      text: text + '\nAnnotation',
      files: [file],
    }))
    expect(dispatch.mock.calls[0][1]).toMatchObject({ text: 'Build\nAnnotation', files: [file] })
    expect(JSON.stringify(save.mock.calls[0][1])).not.toContain('attached content')
  })
})
