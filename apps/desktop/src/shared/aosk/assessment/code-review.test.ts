import { expect, it } from 'vitest'
import type { Item } from '@pixelsky/protocol'
import { hasReviewTrigger, isProtectedWrite, outsideWorkspace, publicEvidence } from './evidence'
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
  expect(publicEvidence(changed('.env.example'))?.text).toContain('identity-material')
})

it('compares reported absolute writes with all configured project roots', () => {
  const roots = ['C:/Project', 'D:/Allowed']
  expect(outsideWorkspace('c:/project/src/a.ts', roots)).toBe(false)
  expect(outsideWorkspace('D:/Allowed/a.ts', roots)).toBe(false)
  expect(outsideWorkspace('C:/Project-Other/a.ts', roots)).toBe(true)
  expect(outsideWorkspace('/mnt/c/Project/a.ts', roots)).toBe(false)
  expect(outsideWorkspace('../other/a.ts', roots)).toBe(false)
  const item = changed('C:/Project-Other/a.ts')
  expect(ruleFindings([item], new Set([item.id]), 'en', roots)[0]?.finding?.category).toBe('unexpected_write')
})