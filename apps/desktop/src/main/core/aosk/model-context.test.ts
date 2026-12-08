import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { emptySnapshot, type Item, type SessionRecord } from '@pixelsky/protocol'
import { expect, it } from 'vitest'
import { aoskModelContext } from './model-context'

const record: SessionRecord = {
  id: 's', projectId: 'p', cwd: '', engine: 'codex', engineSessionId: null, model: null, effort: null,
  permissionMode: 'plan', ultracode: false, fast: false, thinkingSummaries: false,
  title: 'Test', createdAt: 1, updatedAt: 1, lastOutcome: null,
}

it('builds bounded public background from the supplied session and explicit workspace only', async () => {
  const root = await mkdtemp(join(tmpdir(), 'aosk-context-'))
  const workspace = join(root, 'project')
  try {
    await mkdir(workspace)
    await Promise.all([
      writeFile(join(workspace, 'AGENTS.md'), 'Project rule: run the focused check. token=private-example-value'),
      writeFile(join(workspace, 'source.ts'), 'PRIVATE_SOURCE'),
      writeFile(join(root, 'AGENTS.md'), 'OUTSIDE_WORKSPACE'),
    ])
    const session = emptySnapshot({ ...record, cwd: root }, [
      { kind: 'user', id: 'u', text: 'Inspect the receipt.', createdAt: 1 },
      { kind: 'user', id: 'c', text: 'INTERNAL_CORRECTION', createdAt: 2, mode: 'guidance', source: 'aosk-correction' },
      { kind: 'reasoning', id: 'raw', text: 'PRIVATE_REASONING', status: 'completed' },
      { kind: 'reasoning', id: 'summary', text: 'Public model summary.', publicSummary: true, status: 'completed' },
      { kind: 'assistant', id: 'draft', text: 'UNFINISHED', status: 'running' },
      { kind: 'assistant', id: 'reply', text: 'Check complete.<oai-mem-citation>PRIVATE_PATH', status: 'completed',
        memoryCitations: [{ path: 'PRIVATE_PATH', lineStart: 1, lineEnd: 3, note: 'Use the prior fixture.' }] },
      { kind: 'todo', id: 'plan', status: 'running', steps: [{ taskKey: '2', text: 'Verify cwd.', status: 'in_progress' }] },
      { kind: 'tool', id: 't', tool: 'read', name: 'read', title: 'Read', output: 'RAW_TOOL_BODY', status: 'completed' },
      { kind: 'aosk', id: 'review', at: 2, role: 'supervise', level: 2, evidenceIds: [], text: 'Review the failure.' },
      { kind: 'aosk', id: 'distill', at: 3, role: 'distill', level: 1, evidenceIds: [], text: 'Failure reproduced.' },
    ])
    session.runs.agents.push({
      id: 'a', label: 'agent', type: 'Codex', model: 'm', state: 'completed', startedAt: 1, durationMs: 2,
      tokens: 4, toolCalls: 1, phase: null, prompt: 'Inspect the queue boundary.', result: 'RAW_AGENT_RESULT', toolUseId: 't',
    })
    const rows = await aoskModelContext(session, workspace)
    expect(rows).toHaveLength(7)
    expect(rows.every(row => row.id.startsWith('aosk-context-') && row.kind === 'public')).toBe(true)
    const packed = rows.map(row => row.text).join('\n')
    for (const expected of ['Inspect the receipt.', 'Check complete.', 'Project rule', 'Verify cwd.', 'prior fixture',
      'Public model summary.', 'Inspect the queue boundary.', 'Review the failure.', 'Failure reproduced.'])
      expect(packed).toContain(expected)
    expect(packed).not.toMatch(/PRIVATE_|INTERNAL_CORRECTION|UNFINISHED|RAW_|OUTSIDE_WORKSPACE|private-example-value/)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

it('bounds the newest public transcript, dispatches and published reports', async () => {
  const items: Item[] = []
  for (let i = 0; i < 40; i++) {
    items.push({ kind: 'assistant', id: 'a' + i, text: 'reply-' + i + ' ' + 'x'.repeat(2_000), status: 'completed' })
    items.push({ kind: 'aosk', id: 'r' + i, role: 'distill', at: i, level: 1, evidenceIds: [], text: 'report-' + i + '-end' })
  }
  const session = emptySnapshot(record, items)
  session.subagents = [{ id: 'agent', label: 'agent', status: 'running', message: 'NOT_A_BRIEF', task: 'Read queue source.' }]
  const rows = await aoskModelContext(session, '')
  const packed = rows.map(row => row.text).join('\n')
  expect(packed).toContain('reply-39 ')
  expect(packed).toContain('report-39-end')
  expect(packed).toContain('Read queue source.')
  expect(packed).not.toMatch(/reply-0 |report-0-end|NOT_A_BRIEF/)
  expect(rows.every(row => row.text.length < 5000)).toBe(true)
  expect(packed.length).toBeLessThan(15000)
})
