import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, vi } from 'vitest'
import type { Item } from '@pixelsky/protocol'
import { agnesContext } from '../src/codex/agnes-context'
import { evaluateAdvisor } from '../src/codex/subagent-advisor'
import { CodexTranslator } from '../src/codex/translate'

const user = (id: string, text: string): Extract<Item, { kind: 'user' }> => ({ kind: 'user', id, text, createdAt: 1 })

it('passes only the dispatch brief and the allowed, bounded parent context to the evaluator', async () => {
  const root = await mkdtemp(join(tmpdir(), 'agnes-context-'))
  const cwd = join(root, 'project')
  const home = join(root, 'codex')
  try {
    await Promise.all([mkdir(cwd), mkdir(home)])
    await Promise.all([
      writeFile(join(root, 'AGENTS.md'), 'OUTSIDE_PARENT'),
      writeFile(join(cwd, 'agent.md'), 'Workspace rule.'),
      writeFile(join(home, 'AGENTS.md'), 'User style.'),
      writeFile(join(home, 'config.toml'), 'PRIVATE_CONFIG'),
      writeFile(join(cwd, 'any.txt'), 'PRIVATE_ATTACHMENT'),
    ])
    const items: Item[] = [
      user('older', 'Earlier user.'),
      { kind: 'todo', id: 'old-plan', steps: [{ text: 'STALE_TODO', status: 'pending' }], status: 'completed' },
      { kind: 'reasoning', id: 'old-summary', text: 'STALE_SUMMARY', status: 'completed', publicSummary: true },
      user('new', 'Current goal.'),
      { ...user('reconnect', 'AUTO_RECONNECT'), reconnect: 1 },
      { ...user('dismissed', 'UNSENT'), dismissed: true },
      { kind: 'tool', id: 'tool', tool: 'read', name: 'read', title: 'Read', output: 'RAW_TOOL', status: 'completed' },
      { kind: 'reasoning', id: 'private', text: 'RAW_REASONING', status: 'completed' },
      { kind: 'reasoning', id: 'summary', text: 'Published summary.', status: 'completed', publicSummary: true },
      { kind: 'assistant', id: 'reply', text: 'Public reply.', status: 'completed', memoryCitations: [
        { path: 'DO_NOT_SEND_PATH', lineStart: 1, lineEnd: 3, note: 'Relevant remembered preference.' },
      ] },
      { kind: 'assistant', id: 'draft', text: 'UNFINISHED_REPLY', status: 'running' },
      { kind: 'todo', id: 'plan', steps: [{ taskKey: '1.1', text: 'Verify feature.', status: 'in_progress' }], status: 'running' },
    ]
    const ctx = await agnesContext(items, cwd, home)
    expect(ctx).toEqual({
      conversation: [
        { role: 'user', text: 'Earlier user.' },
        { role: 'user', text: 'Current goal.' },
        { role: 'assistant', text: 'Public reply.' },
      ],
      agentInstructions: [
        { scope: 'user', text: 'User style.' },
        { scope: 'workspace', text: 'Workspace rule.' },
      ],
      todo: [{ taskKey: '1.1', text: 'Verify feature.', status: 'in_progress' }],
      citedMemory: ['Relevant remembered preference.'],
      publicSummaries: ['Published summary.'],
    })
    const evaluate = vi.fn().mockResolvedValue('{"difficulty":"medium"}')
    await expect(evaluateAdvisor('judge', 'Verify one feature; report the test evidence.', evaluate, [], 200, undefined, undefined, 'low', ctx))
      .resolves.toEqual({ difficulty: 'medium' })
    const prompt = evaluate.mock.calls[0][1]
    expect(prompt).toContain('Verify one feature; report the test evidence.')
    expect(prompt).toContain(JSON.stringify(ctx))
    expect(prompt).not.toMatch(/RAW_|STALE_|OUTSIDE_|PRIVATE_|AUTO_RECONNECT|UNSENT|UNFINISHED|DO_NOT_SEND_PATH/)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

it('tags only the native public summary field; raw reasoning stays out', async () => {
  const translator = new CodexTranslator(() => {})
  translator.item({ type: 'reasoning', id: 'raw', content: ['UNCIRCULATED'] }, true)
  translator.item({ type: 'reasoning', id: 'public', summary: ['Visible summary.'], content: ['UNCIRCULATED'] }, true)
  const items = [...translator.items.values()]
  expect(items[0]).not.toHaveProperty('publicSummary')
  expect(items[1]).toMatchObject({ publicSummary: true, text: 'Visible summary.' })
  const ctx = await agnesContext(items, '', '')
  expect(ctx.publicSummaries).toEqual(['Visible summary.'])
  expect(JSON.stringify(ctx)).not.toContain('UNCIRCULATED')
})