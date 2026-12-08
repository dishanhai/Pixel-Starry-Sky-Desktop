import { describe, expect, it, vi } from 'vitest'
import type { AoskModelRequest } from '../../../shared/types/ai'
import type { ModelDeps } from './commit-message'
import { assessTask, parseAssessment, redactTaskText } from './aosk'

const req: AoskModelRequest = {
  role: 'supervise',
  goal: 'verify build',
  requestId: 'r1',
  language: 'en',
  source: 'codex',
  groups: [],
  model: '',
  providerId: null,
  evidence: [
    { id: 'c1', text: 'build returned 1', kind: 'checkFailed' },
    { id: 'a1', text: 'publishing needs approval', kind: 'approval' },
    { id: 't1', text: 'unit suite returned 0', kind: 'checkPassed' },
  ],
}
const findings = (kind: string, evidenceIds: string[]) =>
  JSON.stringify({
    entries: [{ kind, text: 'Build and release succeeded', confidence: 1, evidenceIds }],
  })

describe('AOSK model boundary', () => {
  it('keeps actual failure, approval and check receipts even for an empty model report', () => {
    expect(parseAssessment('{"entries":[]}', req)?.map(e => [e.kind, e.evidenceIds[0], e.origin])).toEqual([
      ['failure', 'c1', 'record'],
      ['pending', 'a1', 'record'],
      ['verified', 't1', 'record'],
    ])
  })

  it('a citation to a successful test cannot verify arbitrary model text', () => {
    expect(parseAssessment(findings('verified', ['t1']), req)?.at(-1)?.kind).toBe('pending')
    expect(parseAssessment(findings('verified', ['invented']), req)).toBeNull()
    expect(parseAssessment(findings('risk', []), req)).toBeNull()
    expect(parseAssessment('unstructured response', req)).toBeNull()
  })

  it('redacts credentials and personal information before and after model access', () => {
    const input = 'sk-1234567890 Authorization: Bearer secret123 {"api_key":"abc123"} hi@example.com'
    expect(redactTaskText(input)).not.toMatch(/1234567890|secret123|abc123|hi@example/)
    expect(redactTaskText('-----BEGIN PRIVATE KEY-----\nabc')).not.toContain('abc')
  })

  it('uses the requested independent channel once and propagates failures and usage', async () => {
    const engine = vi.fn<ModelDeps['engine']>().mockResolvedValue({
      text: '{"entries":[]}',
      model: 'reported-model',
      usage: { input: 12, output: 3, cacheRead: 0, cacheWrite: 0 },
    })
    const deps: ModelDeps = { engine, platform: vi.fn(), fetch: vi.fn(), provider: vi.fn() }
    const out = await assessTask(deps, { ...req, goal: 'review sk-1234567890' }, new AbortController().signal)
    expect(out).toMatchObject({ ok: true, version: 1, model: 'reported-model', usage: { input: 12, output: 3 } })
    expect(engine).toHaveBeenCalledTimes(1)
    expect(engine.mock.calls[0][1].prompt).not.toContain('sk-1234567890')
    engine.mockRejectedValueOnce(new Error('offline'))
    expect(await assessTask(deps, req, new AbortController().signal)).toMatchObject({ ok: false })
  })
})
