import { describe, expect, it } from 'vitest'
import { projectAoskInspector } from './aosk-inspector-model'

function envelope() {
  return {
    revision: 8, updatedAt: 1000,
    data: {
      version: 1, supervise: true, distill: false,
      backgroundRoutes: { account: 'keep-local' },
      task: {
        schemaVersion: 1, sessionId: 'local', state: 'awaiting_verification', mode: 'hybrid', revision: 3,
        spec: { goal: 'Review source', original: 'raw prompt' }, budget: null, spent: 0,
        stages: [{ title: 'Build', state: 'verified' }, { title: 'Check', state: 'awaiting_verification' }],
        checkpoints: [{ at: 80, revision: 2 }],
      },
      reports: [
        { at: 80, role: 'supervise', model: 'review-old', entries: [] },
        { at: 90, role: 'supervise', model: 'review-new', requestedModel: 'review-auto', reportedModel: 'review-new',
          entries: [{ text: 'raw report', finding: { needsUser: true } }, {}] },
        { at: 95, role: 'distill', model: '', requestedModel: 'distill-auto', reportedModel: null, entries: [] },
      ],
    },
  }
}

describe('AOSK inspector projection', () => {
  it('projects only persisted evidence and keeps zero distinct from unknown', () => {
    const got = projectAoskInspector(envelope(), 'local')
    expect(got).toMatchObject({
      status: 'confirmed', revision: 8, updatedAt: 1000, supervise: true, distill: false,
      task: { state: 'awaiting_verification', revision: 3, verified: 1, total: 2, spent: 0, budget: null,
        current: { title: 'Check', state: 'awaiting_verification' }, checkpoint: { at: 80, revision: 2 } },
      supervision: { model: 'review-new', requestedModel: 'review-auto', at: 90, findings: 1, needsUser: 1 },
      refinement: { model: null, requestedModel: 'distill-auto', at: 95 },
    })
    expect(JSON.stringify(got)).not.toMatch(/keep-local|raw prompt|raw report/)
  })
  it('rejects foreign-session and future-schema records', () => {
    expect(projectAoskInspector(envelope(), 'other')).toEqual({ status: 'unavailable' })
    expect(projectAoskInspector({ ...envelope(), data: { ...envelope().data, version: 2 } }, 'local'))
      .toEqual({ status: 'unavailable' })
  })
  it('does not elevate an ambiguous model label on an old report to a confirmed runtime identity', () => {
    const saved = envelope()
    saved.data.reports = saved.data.reports.slice(0, 1)
    expect(projectAoskInspector(saved, 'local')).toMatchObject({ supervision: { model: null, requestedModel: null, at: 80 } })
  })
  it('distinguishes an enabled monitor with no report from zero findings', () => {
    const saved = envelope()
    expect(projectAoskInspector({ ...saved, data: { ...saved.data, task: null, reports: [] } }, 'local'))
      .toMatchObject({ status: 'confirmed', supervise: true, task: null, supervision: null, refinement: null })
  })
})
