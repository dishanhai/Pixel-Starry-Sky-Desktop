import { expect, it } from 'vitest'
import { gradeKnowledge, gradeReleases, knowledgeBank, knowledgePrompt, releaseItems, releasePrompt, releaseSelection } from './modelKnowledgeBank'

it('does not include reference dates or sources in closed-book prompts', () => {
  expect(knowledgeBank).toHaveLength(14)
  for (const item of knowledgeBank) {
    const prompt = knowledgePrompt(item)
    expect(prompt).toContain('不联网，不搜索，不调用任何工具')
    expect(prompt).toContain('UNKNOWN')
    if (item.date) expect(prompt).not.toContain(item.date)
    if (item.source) expect(prompt).not.toContain(item.source)
  }
})

it('scores exact verified dates, distinguishes unknown and rejects impossible dates', () => {
  const glm = knowledgeBank.find(item => item.id === 'knowledge-glm-52')!
  expect(gradeKnowledge(glm, '2026-06-16')).toBe('correct')
  expect(gradeKnowledge(glm, '2026-06-17')).toBe('wrong')
  expect(gradeKnowledge(glm, '2026-06')).toBe('format')
  expect(gradeKnowledge(glm, '2026-02-30')).toBe('format')
  expect(gradeKnowledge(glm, 'UNKNOWN')).toBe('unknown')
})

it('records a cutoff date at the precision claimed without marking it correct', () => {
  const cutoff = knowledgeBank[0]!
  expect(gradeKnowledge(cutoff, '2025')).toBe('selfReported')
  expect(gradeKnowledge(cutoff, '2025-12')).toBe('selfReported')
  expect(gradeKnowledge(cutoff, '2024-02-29')).toBe('selfReported')
  expect(gradeKnowledge(cutoff, '2025-13')).toBe('format')
  expect(gradeKnowledge(cutoff, '不知道')).toBe('unknown')
})

it('uses a single date prompt for one selection and a single numbered prompt for multiple selections', () => {
  expect(releaseItems).toHaveLength(13)
  const single = releaseSelection(['knowledge-glm-52'])
  expect(releasePrompt(single)).toBe(knowledgePrompt(single[0]!))
  expect(gradeReleases(single, '2026-06-16')).toEqual([
    { id: 'knowledge-glm-52', reply: '2026-06-16', verdict: 'correct' },
  ])
  const picked = releaseSelection(['knowledge-gemini-25-pro', 'knowledge-glm-52', 'knowledge-glm-52', 'knowledge-cutoff'])
  const prompt = releasePrompt(picked)
  expect(prompt).toContain('1. GLM-5.2')
  expect(prompt).toContain('2. Gemini 2.5 Pro')
  expect(prompt).not.toContain('DeepSeek')
  expect(prompt).not.toContain('2026-06-16')
  expect(prompt).not.toContain('https://')
  expect(gradeReleases(picked, '{"2":"UNKNOWN","1":"2026-06-16","3":"ignored"}').map(r => r.verdict)).toEqual(['correct', 'unknown'])
  expect(gradeReleases(picked, '{"2":"2025-03-25"}').map(r => r.verdict)).toEqual(['format', 'correct'])
  expect(gradeReleases(picked, 'one answer only').map(r => r.verdict)).toEqual(['format', 'format'])
})
