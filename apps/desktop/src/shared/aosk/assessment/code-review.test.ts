import { expect, it } from 'vitest'
import type { Item } from '@pixelsky/protocol'
import { hasReviewTrigger, publicEvidence } from './evidence'
import { isProtectedWrite } from './write-observation'
import { ruleFindings } from './supervision'

const changed = (path: string, status: 'completed' | 'failed' | 'running' = 'completed'): Item => ({
  id: 'write-1', kind: 'file_change', status, changes: [{
    path, kind: 'update', added: 1, removed: 0, diff: '+identity-material-must-not-leave-host',
  }],
})

it('reports an observed sensitive write with the original receipt, without sending its diff', () => {
  const item = changed('C:\\project\\.env.local')
  const evidence = publicEvidence(item)!
  expect(evidence.text).toContain('sensitive diff withheld')
  expect(evidence.text).not.toContain('identity-material')
  expect(hasReviewTrigger([item], [evidence])).toBe(true)
  expect(ruleFindings([item], new Set([item.id]), 'en')).toMatchObject([{
    kind: 'risk', origin: 'record', evidenceIds: ['write-1'],
    finding: { category: 'unexpected_write', severity: 'high' },
  }])
  expect(ruleFindings([item], new Set(), 'en')).toEqual([])
})

it('does not turn failed writes or ordinary template and build artifacts into confirmed alerts', () => {
  const cases = [changed('.git/config', 'failed'), changed('.env.example'), changed('build/cache.tmp')]
  expect(cases.flatMap(item => ruleFindings([item], new Set([item.id]), 'en'))).toEqual([])
  expect(isProtectedWrite('.git/config')).toBe(true)
  expect(isProtectedWrite('.env.example')).toBe(false)
  const template = changed('.env.example')
  expect(publicEvidence(template, { [template.id]: [{
    reported: '.env.example', display: '.env.example', scope: 'workspace', permission: 'workspace',
    sensitive: false, operation: 'update',
  }] })?.text).toContain('identity-material')
})

it('uses the resolved workspace scope and withholds diff contents outside its grants', () => {
  const item = changed('C:/Project-Other/a.ts')
  const writes = { [item.id]: [{
    reported: 'C:/Project-Other/a.ts', display: 'C:/Project-Other/a.ts', actual: 'C:/Project-Other/a.ts',
    scope: 'external', permission: 'outside', sensitive: false, operation: 'update',
  } as const] }
  expect(publicEvidence(item, writes)?.text).not.toContain('identity-material')
  expect(ruleFindings([item], new Set([item.id]), 'en', writes)[0]?.text).toContain('outside the session workspace')
})

it('does not treat a projectless chat storage path as a declared workspace', () => {
  const doc = changed('C:/repo/technical-docs/phase3.md')
  expect(ruleFindings([doc], new Set([doc.id]), 'en', { [doc.id]: [{
    reported: 'C:/repo/technical-docs/phase3.md', display: 'C:/repo/technical-docs/phase3.md',
    scope: 'unbound', permission: 'unknown', sensitive: false, operation: 'update',
  }] })).toMatchObject([{ kind: 'pending', finding: { severity: 'low' } }])
  const secret = changed('C:/repo/.env.local')
  expect(ruleFindings([secret], new Set([secret.id]), 'en')).toHaveLength(1)
})
