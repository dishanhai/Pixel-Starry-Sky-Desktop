import { it, expect } from 'vitest'
import type { Item, SessionSnapshot } from '@pixelsky/protocol'
import { createTask, transition, observe, turnItems } from './index'

// Reproducible stream projection benchmark. All 50,002 input items are synthetic.
const task = transition(
  createTask({ id: 'task', sessionId: 'session', goal: 'measure', now: 0 }),
  { type: 'dispatch', stageId: 'p1-s1', turnId: 'active' },
  1,
)
const history: Item[] = Array.from({ length: 50_000 }, (_, n) => ({
  kind: 'assistant',
  id: String(n),
  text: 'past',
  status: 'completed',
}))
const snapshot = {
  record: { id: 'session' },
  turnId: 'active',
  items: [
    ...history,
    { kind: 'user', turnId: 'active', mode: 'normal', id: 'user', text: 'measure', createdAt: 1 },
    { kind: 'assistant', id: 'reply', text: 'delta', status: 'running' },
  ],
} as SessionSnapshot
it('measures active-turn observation on 50,002 synthetic items', () => {
  const before = () => {
    const stage = task.stages.find(s => s.state === 'running')!
    const stats = snapshot.items.find(i => i.kind === 'turn_stats' && i.turnId === stage.turnId)
    const items = turnItems(snapshot.items, stage.turnId!)
    return stats ? 0 : items.length
  }
  const after = () => {
    const projected = observe(task, snapshot, 2)
    return projected === task ? 1 : 0
  }
  function sample(run: () => number) {
    let sink = 0
    for (let n = 0; n < 100; n++) sink += run()
    const samples: number[] = []
    for (let round = 0; round < 5; round++) {
      const start = performance.now()
      for (let n = 0; n < 200; n++) sink += run()
      samples.push(((performance.now() - start) * 1000) / 200)
    }
    expect(sink).toBe(1100)
    return samples.sort((a, b) => a - b)[2]
  }
  console.info('AOSK active observation, median µs/delta (5 × 200 iterations after 100 warmup)', {
    before: sample(before),
    after: sample(after),
  })
})
