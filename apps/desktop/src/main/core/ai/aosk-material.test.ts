import { expect, it } from 'vitest'
import { parseAssessment } from './aosk'
import type { AoskModelRequest } from '../../../shared/types/ai'

const request: AoskModelRequest = { role: 'supervise', goal: 'Finish verification', requestId: 'r',
  language: 'zh', source: 'codex', groups: [], model: '', providerId: null,
  evidence: [{ id: 'progress', text: '类型检查通过；自动纠偏复验和内联回复仍在运行。', kind: 'public' },
    { id: 'failed', text: 'node check.cjs\nError: missing ready.txt\nexit=1', kind: 'checkFailed' }] }
const entry = {
  kind: 'risk', text: '验收脚本因缺少 ready.txt 退出 1。', confidence: .96, evidenceIds: ['failed'],
  assessment: { title: '验收输入缺失', category: 'quality', severity: 'high', relevance: 'in_scope',
    needsCorrection: true, needsUser: false, nextAction: '生成 ready.txt 后重跑 node check.cjs。', status: 'observed' },
  finding: { category: 'quality', severity: 'high', impact: '验收脚本无法执行断言。',
    recommendation: '生成 ready.txt 后重跑 node check.cjs。', needsUser: false },
  observation: { id: 'failed', excerpt: 'Error: missing ready.txt' },
}
const parse = (item: unknown, req = request) => parseAssessment(JSON.stringify({ entries: [item] }), req)
const model = (items: ReturnType<typeof parse>) => items?.filter(item => item.origin === 'model')

it('ignores checklist boilerplate when verification is still running', () => {
  const result = parse({ ...entry, text: '现有证据不足以完成端到端验收，请补齐回执和截图。',
    evidenceIds: ['progress'], observation: { id: 'progress', excerpt: '自动纠偏复验和内联回复仍在运行' },
    assessment: { ...entry.assessment, status: 'pending_verification' } })
  expect(model(result)).toEqual([])
  expect(result).toEqual([expect.objectContaining({ receipt: 'checkFailed' })])
})

it.each(['risk', 'failure'])('keeps an observed %s with impact and next action only', kind => {
  const subject = { ...entry, kind }
  expect(model(parse(subject))).toEqual([expect.objectContaining({ kind, observationId: 'failed' })])
  expect(model(parse({ ...subject, observation: { id: 'failed', excerpt: 'hypothetical failure' } }))).toEqual([])
  expect(model(parse({ ...subject, observation: { id: 'progress', excerpt: '类型检查通过' } }))).toEqual([])
  expect(model(parse({ ...subject, finding: { ...entry.finding, impact: '' } }))).toEqual([])
  expect(model(parse({ ...subject, assessment: { ...entry.assessment, nextAction: '' } }))).toEqual([])
})

it('still answers an explicit monitor follow-up without a new incident', () => {
  expect(model(parse({ ...entry, kind: 'decision', observation: undefined },
    { ...request, purpose: 'supervision-reply' }))).toHaveLength(1)
})
