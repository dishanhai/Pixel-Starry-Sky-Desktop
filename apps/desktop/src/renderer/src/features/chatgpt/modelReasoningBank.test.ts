import { describe, expect, it } from 'vitest'
import { candyReasoningItem, gradeReasoning, reasoningBank, reasoningCategories, reasoningPrompt } from './modelReasoningBank'

describe('built-in model benchmark', () => {
  it('has 30 unique questions balanced across six categories with serializable answer keys', () => {
    expect(reasoningBank).toHaveLength(30)
    expect(new Set(reasoningBank.map(i => i.id)).size).toBe(30)
    for (const category of Object.keys(reasoningCategories))
      expect(reasoningBank.filter(i => i.category === category)).toHaveLength(5)
    for (const item of reasoningBank) {
      expect(gradeReasoning(item, JSON.stringify(item.answer))).toBe('correct')
      expect(reasoningPrompt(item)).toBe(
        item.question + '\n\n只回复一个完整的 JSON 值，遵循题目指定的类型。不要 Markdown、解释或其他文本。',
      )
    }
  })

  it('checks mathematical and spatial examples against independent calculations', () => {
    const answer = (id: string) => reasoningBank.find(i => i.id === id)!.answer
    const n = Array.from({ length: 100 }, (_, i) => i + 51).find(i => i % 7 === 4 && i % 9 === 2)
    expect(answer('math-2')).toBe(n)
    const counts = [4, 3]
    const both = counts.reduce((sum, n) => sum + n * (n - 1), 0)
    expect(both / (7 * 6)).toBe(3 / 7)
    expect(answer('math-1')).toBe('3/7')
    const original = [
      [1, 2, 3],
      [4, 5, 6],
    ]
    expect(answer('grid-1')).toEqual(original[0]!.map((_, col) => original.map(row => row[col]).reverse()))
  })

  it('accepts key reordering but rejects order, type, extra fields and wrapped output', () => {
    const rules = reasoningBank.find(i => i.id === 'instruction-1')!
    expect(gradeReasoning(rules, ' { "enabled": false, "keys": ["b","a"] } ')).toBe('correct')
    expect(gradeReasoning(rules, '{"keys":["a","b"],"enabled":false}')).toBe('wrong')
    expect(gradeReasoning(rules, '{"keys":["b","a"],"enabled":"false"}')).toBe('wrong')
    expect(gradeReasoning(rules, '{"keys":["b","a"],"enabled":false,"extra":null}')).toBe('wrong')
    expect(gradeReasoning(rules, '\x60\x60\x60json\n{"keys":["b","a"],"enabled":false}\n\x60\x60\x60')).toBe('format')
    expect(gradeReasoning(rules, 'answer: []')).toBe('format')
    expect(gradeReasoning(reasoningBank.find(i => i.id === 'instruction-4')!, '[1e999,"null",true]')).toBe('wrong')
  })
})

it('finds the tactile candy minimum independently and grades the final integer', () => {
  // Maximum draw in each shape when a choice of one missing type blocks each matching pair.
  const failures = [[8, 17], [17, 10], [15, 11], [24, 4]] as const
  const guaranteed = (round: number, star: number) =>
    failures.every(([maxRound, maxStar]) => round > maxRound || star > maxStar)
  const totals = Array.from({ length: 25 }, (_, round) =>
    Array.from({ length: 18 }, (_, star) => guaranteed(round, star) ? round + star : Infinity),
  ).flat()
  expect(Math.min(...totals)).toBe(21)
  expect(guaranteed(9, 12)).toBe(true)
  expect(reasoningPrompt(candyReasoningItem)).not.toContain(candyReasoningItem.explanation)
  expect(gradeReasoning(candyReasoningItem, '{"answer":21,"explanation":"按形状选择。"}')).toBe('correct')
  expect(gradeReasoning(candyReasoningItem, '{"answer":29,"explanation":"任意抽取。"}')).toBe('wrong')
  expect(gradeReasoning(candyReasoningItem, '21')).toBe('format')
})
