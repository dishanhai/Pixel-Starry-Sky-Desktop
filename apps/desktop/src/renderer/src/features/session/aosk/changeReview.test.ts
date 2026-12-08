import { expect, it } from 'vitest'
import type { Item } from '@pixelsky/protocol'
import type { WriteObservation } from '../../../../../shared/aosk/assessment/write-observation'
import { changeReviewEvidence, reviewEvidenceSample, selectedReviewEdits } from './changeReview'

const user = (id: string): Item => ({ kind: 'user', id, text: 'test goal', createdAt: 1 })
const change = (path: string, diff: string) => ({ path, diff, kind: 'update' as const, added: 1, removed: 0 })
const edit = (id: string, changes = [change('src/main.ts', '+new code')]): Extract<Item, { kind: 'file_change' }> =>
  ({ kind: 'file_change', id, status: 'completed', changes })
const obs = (reported: string, permission: WriteObservation['permission'] = 'workspace'): WriteObservation =>
  ({ reported, display: reported, operation: 'update', scope: 'workspace', permission, sensitive: false })

it('selects only completed edits shown at click time and rejects a changed user turn', () => {
  const current = edit('one')
  const selection = { userItemId: 'current', refs: ['old', 'one', 'running'] }
  const items: Item[] = [user('previous'), edit('old'), user('current'), current, edit('new'),
    { ...edit('running'), status: 'running' }]
  expect(selectedReviewEdits(items, selection)).toEqual([current])
  expect(selectedReviewEdits([...items, user('next'), edit('next-edit')], selection)).toBeNull()
})

it('uses only confirmed diffs, omits protected or unverified writes and bounds excerpts', () => {
  const filePaths = ['src/main.ts', '.env.local', 'outside.ts', 'unknown.ts', 'mismatch.ts']
  const item = edit('one', filePaths.map((p, i) => change(p, i ? 'do-not-send-' + i : 'legitimate\n' + 'x'.repeat(1200))))
  const rows = changeReviewEvidence([item], {
    one: [obs(filePaths[0]), obs(filePaths[1]), obs(filePaths[2], 'outside'),
      obs(filePaths[3], 'unknown'), obs('other.ts')],
  })
  expect(rows).toHaveLength(1)
  expect(rows[0].id).toBe('one')
  expect(rows[0].text).toContain('legitimate')
  expect(rows[0].text).toContain('truncated')
  expect(rows[0].text).not.toMatch(/do-not-send|\.env|outside\.ts/)
  expect(changeReviewEvidence([item], {})).toEqual([])
})

it('keeps agent evidence in the bounded review and labels a verified mixed file', () => {
  const main = Array.from({ length: 24 }, (_, i) => edit('main-' + i));
  const agent = { ...edit('child'), subagent: 'fixer', subagentCall: 'spawn' };
  const sample = reviewEvidenceSample([...main, agent]);
  expect(sample).toHaveLength(20);
  expect(sample.at(-1)).toBe(agent);
  const observed = { ...obs('src/main.ts'), key: 'same-file' };
  const rows = changeReviewEvidence([main[0], agent], { 'main-0': [observed], child: [observed] });
  expect(rows[0].text).toContain('Main agent');
  expect(rows[1].text).toContain('Agent fixer');
  expect(rows.every(row => row.text.includes('[mixed sources]'))).toBe(true);
})
