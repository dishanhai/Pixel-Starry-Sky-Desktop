import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { readCodexDispatchInput, threadTime } from '../src/codex/runs'
import { CodexTranslator } from '../src/codex/translate'
import { Store } from '../src/store'
import { makeTmp, removeTmp } from './helpers/tmp'

const child = '01a24bd2-d80c-7a21-9585-bf3720a6181d'
const parent = 'parent'
const marker = '00000000-0000-0000-0000-000000000007'
const task = '[pixelsky-agnes:' + marker + ']\nExample task'
let root: string

beforeEach(() => { root = makeTmp('agnes-trace') })
afterEach(() => removeTmp(root))

describe('Agnes trace provenance', () => {
  it('matches the initial native inter-agent receipt and restores the badge only for the same thread and model', () => {
    const d = new Date(threadTime(child)!)
    const pad = (n: number) => String(n).padStart(2, '0')
    const folder = join(root, 'sessions', String(d.getFullYear()), pad(d.getMonth() + 1), pad(d.getDate()))
    mkdirSync(folder, { recursive: true })
    const file = join(folder, 'rollout-2026-12-06T22-47-18-' + child + '.jsonl')
    const meta = { type: 'session_meta', payload: { id: child, source: {
      subagent: { thread_spawn: { parent_thread_id: parent, agent_path: '/root/check' } },
    } } }
    const message = { type: 'response_item', payload: {
      type: 'agent_message', author: '/root', recipient: '/root/check',
      content: [{ type: 'input_text', text: 'Task envelope' }, { type: 'encrypted_content', encrypted_content: task }],
    } }
    writeFileSync(file, JSON.stringify(meta) + '\n')
    const translator = new CodexTranslator(() => {}, undefined, undefined, undefined, true,
      id => readCodexDispatchInput(root, parent, id))
    translator.registerAgnesDispatch(marker, 'gpt-6-luna')
    translator.subagent({ id: 'spawn', kind: 'started', agentThreadId: child, model: 'gpt-6-luna' }, true)
    expect(translator.agents.get(child)?.modelSource).toBeUndefined()
    writeFileSync(file, JSON.stringify(meta) + '\n' + JSON.stringify(message) + '\n')
    expect(readCodexDispatchInput(root, 'other-parent', child)).toBe('')
    translator.child(child, 'item/completed', { item: { type: 'agentMessage' } })
    const verified = translator.agents.get(child)!
    expect(verified.modelSource).toBe('agnes')

    const record = { id: 'session', engine: 'codex' as const, engineSessionId: parent }
    const same = { ...verified, modelSource: undefined }
    const match = { ...same, id: 'unconfirmed', modelSource: 'agnes-match' as const }
    const rejected = { ...same, id: 'rejected', modelSource: 'agnes-unadopted' as const }
    new Store(root).saveAgnesDispatches(record, [verified, match, rejected])
    const store = new Store(root)
    const runs = { workflows: [], agents: [same, { ...match, modelSource: undefined }, { ...rejected, modelSource: undefined }] }
    expect(store.restoreAgnesDispatches(record, runs).agents.map(a => a.modelSource)).toEqual(['agnes', undefined, 'agnes-unadopted'])
    expect(store.restoreAgnesDispatches({ ...record, engineSessionId: 'different' }, runs)).toEqual(runs)
    const differentModel = { workflows: [], agents: [{ ...same, model: 'gpt-6.2-sol' }] }
    expect(store.restoreAgnesDispatches(record, differentModel)).toEqual(differentModel)
  })
})
