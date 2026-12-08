import { describe, expect, it } from 'vitest'
import { createTask, transition } from './index'

function task(goal: string, strategy: 'phased' | 'direct' = 'phased') {
  return createTask({ id: 't', sessionId: 's', mode: 'automatic', goal, now: 1, strategy })
}
describe('stage-specific acceptance', () => {
  it.each([
    ['Phase 1: build A', 'Acceptance: run `test-A`', 'Phase 2: build B', 'Acceptance: run `test-B`'],
    ['## 阶段一：审查', '验收：执行 `test-A`', '## 阶段二：修复', '验收：执行 `test-B`'],
    ['1. inspect', '验收条件：`inspect`', '2. ship', '验收条件：`ship`'],
  ])('assigns criteria to their authored section, including %s', (first, a, second, b) => {
    const prompt = [first, a, second, b].join('\n')
    expect(task(prompt).stages.map(s => s.acceptance)).toEqual([[a], [b]])
    expect(task(prompt, 'direct').stages.map(s => s.acceptance)).toEqual([[a, b]])
  })
  it('keeps project-level/final checks for the final stage; an explicitly all-stage rule applies to each', () => {
    const goal =
      'Acceptance: deliver product\nPhase 1: build A\nAcceptance: A\nGlobal acceptance: common check\nFinal acceptance: final build\nPhase 2: build B\nAcceptance: B'
    const [first, second] = task(goal).stages
    expect(first.acceptance).toEqual(['Acceptance: A', 'Global acceptance: common check'])
    expect(second.acceptance).toEqual([
      'Acceptance: deliver product',
      'Global acceptance: common check',
      'Final acceptance: final build',
      'Acceptance: B',
    ])
  })
  it('preserves a single unstructured goal and assigns multiline acceptance lists to their own phase', () => {
    expect(task('验收：输出报告').stages[0].acceptance).toEqual(['验收：输出报告'])
    const stages = task('阶段一：检查\n验收标准：\n- 运行 `lint`\n- 输出清单\n阶段二：实施\n最终验收：`release`').stages
    expect(stages[0].acceptance).toEqual(['运行 `lint`', '输出清单'])
    expect(stages[1].acceptance).toContain('最终验收：`release`')
    expect(stages[1].acceptance).not.toContain('运行 `lint`')
  })
  it('does not leak unrelated criteria when adopting a model outline; unassigned criteria stay at final handoff', () => {
    const initial = task('Phase 1: build A\nAcceptance: A\nPhase 2: build B\nAcceptance: B')
    const adopted = transition(initial, { type: 'adoptPlan', titles: ['Phase 1: build A', 'prepare C', 'deliver'] }, 2)
    expect(adopted.stages[0].acceptance).toEqual(['Acceptance: A'])
    expect(adopted.stages[1].acceptance).toEqual(['prepare C'])
    expect(adopted.stages[2].acceptance).toContain('Acceptance: B')
    expect(adopted.stages[2].acceptance).not.toContain('Acceptance: A')
  })
})
