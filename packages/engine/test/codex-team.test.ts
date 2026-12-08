import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { join } from 'node:path'
import { makeTmp, removeTmp } from './helpers/tmp'
import { CodexTeam, teamScopeKey, type TeamReply } from '../src/codex/team'

let dir: string, team: CodexTeam, peer: CodexTeam, serial: number
const decode = (r: TeamReply) => JSON.parse(r.contentItems[0]!.text)
function tool(actor: string, args: Record<string, unknown>, target = team) {
  const r = target.call(actor, 'c' + ++serial, args)
  return { ok: r.success, ...decode(r) }
}
const spawn = (children: string[]) => team.observe('lead', {
  id: 's', type: 'collabAgentToolCall', tool: 'spawnAgent', senderThreadId: 'lead', receiverThreadIds: children, status: 'completed',
})
beforeEach(() => {
  dir = makeTmp('codex-team'); serial = 0
  const file = join(dir, 'team.sqlite')
  team = new CodexTeam(file, 'lead'); peer = new CodexTeam(file, 'lead')
  team.toggle(true); spawn(['writer', 'reviewer'])
})
afterEach(() => { peer.close(); team.close(); removeTmp(dir) })

describe('authenticated native Codex team', () => {
  it('uses one winner across SQLite connections; unfinished dependencies cannot be claimed; claim retries are idempotent', () => {
    const { task } = tool('lead', { action: 'add', title: 'source' })
    const dep = tool('lead', { action: 'add', title: 'package', requires: [task] }).task
    expect(tool('writer', { action: 'claim', task: dep }).ok).toBe(false)
    const args = { action: 'claim', task }
    const wins = [team.call('writer', 'claim', args), peer.call('reviewer', 'claim', args)].filter(r => r.success)
    expect(wins).toHaveLength(1)
    expect(team.call('writer', 'claim', args)).toEqual(wins[0])
    expect(tool('lead', { action: 'add', title: 'cycle', requires: [9999] }).ok).toBe(false)
  })
  it('ties independent review to the exact submission, rejects self- and stale reviews, invalidates downstream approvals', () => {
    const create = (title: string, requires?: number[]) => tool('lead', { action: 'add', title, requires }).task
    const submit = (task: number, artifact: string) => tool('writer', { action: 'submit', task, artifact, evidence: 'test run xyz' }).version
    const review = (task: number, version: string, actor = 'reviewer') => tool(actor, { action: 'review', task, version, verdict: 'pass', evidence: 'Inspected snapshot and replayed abc.' })
    const one = create('one'), two = create('two', [one])
    tool('writer', { action: 'claim', task: one })
    const first = submit(one, 'exact diff 1')
    expect(review(one, first, 'writer').ok).toBe(false)
    expect(review(one, first).ok).toBe(true)
    expect(tool('writer', { action: 'claim', task: two }).ok).toBe(true)
    const oldDependent = submit(two, 'child diff')
    expect(review(two, oldDependent).ok).toBe(true)
    const second = submit(one, 'changed diff')
    expect(second).not.toBe(first)
    expect(review(one, first).ok).toBe(false)
    const downstream = tool('writer', { action: 'status', task: two })
    expect(downstream.state).toBe('changes')
    expect(review(two, downstream.version).ok).toBe(false)
    expect(review(one, second).ok).toBe(true)
    expect(review(two, oldDependent).ok).toBe(false)
    expect(review(two, submit(two, 'child diff')).ok).toBe(true)
    expect(tool('reviewer', { action: 'status', task: one }).audits).toHaveLength(2)
  })
  it('isolates mailboxes and native sessions; queueing is not waking or reading; replay does not double-send', () => {
    const to = { action: 'message', to: 'reviewer', text: 'Review only that patch.' }
    const saved = team.call('writer', 'stable', to)
    expect(decode(saved)).toMatchObject({ delivery: 'queued', wokeAgent: false })
    expect(peer.call('writer', 'stable', to)).toEqual(saved)
    expect(tool('lead', { action: 'inbox' }).retrieved).toEqual([])
    expect(tool('stranger', { action: 'inbox', actor: 'reviewer' }).ok).toBe(false)
    expect(tool('reviewer', { action: 'inbox' }).retrieved).toHaveLength(1)
    expect(tool('reviewer', { action: 'inbox' }).retrieved).toEqual([])
    expect(tool('writer', { ...to, to: 'stranger' }).ok).toBe(false)
    const foreign = new CodexTeam(join(dir, 'other.sqlite'), 'outside')
    try {
      foreign.toggle(true)
      expect(tool('writer', { action: 'inbox' }, foreign).ok).toBe(false)
      expect(tool('outside', { action: 'message', to: 'writer', text: 'cross' }, foreign).ok).toBe(false)
    } finally { foreign.close() }
    expect(teamScopeKey('w', 'lead')).not.toBe(teamScopeKey('x', 'lead'))
    expect(teamScopeKey('w', 'lead')).not.toBe(teamScopeKey('w', 'other'))
  })
  it('exposes only authentic terminal native send status; foreign sender, target, and duplicates are ignored', () => {
    const event = { type: 'collabAgentToolCall', id: 'm1', tool: 'sendMessage', senderThreadId: 'writer', receiverThreadIds: ['reviewer'], status: 'completed', prompt: 'hello' }
    team.observe('writer', event); team.observe('writer', event)
    team.observe('writer', { ...event, id: 'm2', status: 'failed', prompt: 'failed example' })
    team.observe('outsider', { ...event, id: 'm3', prompt: 'foreign sender' })
    team.observe('writer', { ...event, id: 'm4', receiverThreadIds: ['outsider'], prompt: 'foreign receiver' })
    team.observe('writer', { ...event, id: 'm5', senderThreadId: 'reviewer', prompt: 'forged sender' })
    expect(team.summary('messages').match(/native-accepted/g)).toHaveLength(1)
    expect(team.summary('messages')).toContain('native-failed')
    expect(team.summary('messages')).not.toMatch(/foreign|forged/)
    expect(tool('reviewer', { action: 'inbox' }).retrieved).toEqual([])
  })
  it('supports explicit public subagent fallback without exposing inbox; disabling preserves existing records', () => {
    const { task } = tool('lead', { action: 'add', title: 'handoff' })
    const item = { type: 'agentMessage', id: 'public-1', text: 'PIXELSKY_TEAM '+JSON.stringify({ action: 'claim', task, actor: 'lead' }) }
    expect(team.observe('outsider', item)).toBeUndefined()
    expect(team.observe('writer', item)).toContain('writer')
    expect(team.observe('writer', { ...item, id: 'public-2', text: 'PIXELSKY_TEAM {"action":"inbox"}' })).toBeUndefined()
    expect(tool('lead', { action: 'status', task }).owner).toBe('writer')
    team.toggle(false)
    expect(tool('writer', { action: 'status' }).ok).toBe(false)
    team.close(); expect(peer.enabled()).toBe(false)
    peer.toggle(true); expect(tool('lead', { action: 'status', task }, peer).owner).toBe('writer')
  })
})
