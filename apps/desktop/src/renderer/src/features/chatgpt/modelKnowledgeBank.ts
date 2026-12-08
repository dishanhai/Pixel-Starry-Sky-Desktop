type KnowledgeItem = { id: string; name: string; question: string; date?: string; source?: string }
export type KnowledgeVerdict = 'correct' | 'wrong' | 'format' | 'unknown' | 'selfReported'

const release = (id: string, name: string, event: string, date: string, source: string): KnowledgeItem => ({
  id: 'knowledge-' + id,
  name,
  question: name + event + '是哪一天？按厂商公告所用当地日期作答。',
  date,
  source,
})

export const knowledgeBank: readonly KnowledgeItem[] = [
  {
    id: 'knowledge-cutoff',
    name: '知识截止时间（模型自报）',
    question: '你的预训练知识截止时间是什么时候？只报告你有依据的精度，不要根据当前日期、模型名字或对别的模型的了解推测。',
  },
  release('glm-52', 'GLM-5.2', '公开上线并开源', '2026-06-16', 'https://www.zhipuai.cn/zh/research/161'),
  release('deepseek-v41-flash', 'DeepSeek-V4.1-Flash', '首次公开发布（不是 1017 更新）', '2026-09-10', 'https://api-docs.deepseek.com/news/news260910/'),
  release('deepseek-r1', 'DeepSeek-R1', '首次公开发布（不是 R1-Lite-Preview 或 R1-0528）', '2025-01-20', 'https://api-docs.deepseek.com/news/news250120/'),
  release('claude-37', 'Claude 3.7 Sonnet', '首次公开发布', '2025-02-24', 'https://www.anthropic.com/news/claude-3-7-sonnet'),
  release('gpt-45', 'GPT-4.5', '首次公开发布研究预览版', '2025-02-27', 'https://openai.com/index/introducing-gpt-4-5/'),
  release('gemini-25-pro', 'Gemini 2.5 Pro', '首次公开推出实验版（不是后续预览或正式版）', '2025-03-25', 'https://aistudio.google.com/docs/changelog#03-25-2025'),
  release('qwen3', 'Qwen3', '由 Qwen 团队在官方博客宣布公开发布首批模型', '2025-04-29', 'https://qwenlm.github.io/blog/qwen3/'),
  release('grok-4', 'Grok 4', '在 xAI 官方公告首次发布（按公告所用日期）', '2025-07-09', 'https://x.ai/news/grok-4'),
  release('llama-4', 'Llama 4 Scout 和 Maverick', '公开发布（不是 Behemoth 预告）', '2025-04-05', 'https://ai.meta.com/blog/llama-4-multimodal-intelligence/'),
  release('mistral-small-31', 'Mistral Small 3.1', '公开发布', '2025-03-17', 'https://mistral.ai/news/mistral-small-3-1/'),
  release('minimax-m2', 'MiniMax M2', '正式上线并开源', '2025-10-27', 'https://www.minimax.io/blog/minimax-m2-en-1748600000'),
  release('nemotron-3-nano', 'Nemotron 3 Nano', '正式公开可用（不是 Super 或 Ultra）', '2025-12-15', 'https://nvidianews.nvidia.com/news/nvidia-debuts-nemotron-3-family-of-open-models'),
  release('kimi-k25', 'Kimi K2.5', '首次公开发布', '2026-01-27', 'https://www.kimi.com/en/help/docs-and-sheets/docs-and-sheets-overview'),
]

export const cutoffItem = knowledgeBank[0]!
export const releaseItems = knowledgeBank.filter(item => item.date)

export function releaseSelection(ids: readonly string[]): KnowledgeItem[] {
  return releaseItems.filter(item => ids.includes(item.id))
}

export function releasePrompt(items: readonly KnowledgeItem[]): string {
  if (items.length === 1) return knowledgePrompt(items[0]!)
  const questions = items.map((item, i) => (i + 1) + '. ' + item.question).join('\n')
  const shape = JSON.stringify(Object.fromEntries(items.map((_, i) => [i + 1, 'YYYY-MM-DD 或 UNKNOWN'])))
  return '闭卷测试：只用你已掌握的知识。不联网，不搜索，不调用任何工具。\n' + questions +
    '\n只返回一个 JSON 对象，用题号作键，每道题单独填写 YYYY-MM-DD；不知道就填 UNKNOWN。格式为：' + shape
}

export function gradeReleases(items: readonly KnowledgeItem[], reply: string) {
  let answers: unknown = null
  if (items.length > 1) {
    try { answers = JSON.parse(reply.trim()) } catch { /* malformed replies are marked per item below */ }
  }
  return items.map((item, i) => {
    const answer = items.length === 1 ? reply : answers && typeof answers === 'object' && !Array.isArray(answers)
      ? (answers as Record<string, unknown>)[String(i + 1)] : undefined
    return {
      id: item.id,
      reply: typeof answer === 'string' ? answer : '',
      verdict: typeof answer === 'string' ? gradeKnowledge(item, answer) : 'format' as const,
    }
  })
}

export function knowledgePrompt(item: KnowledgeItem): string {
  const format = item.date ? 'YYYY-MM-DD' : 'YYYY、YYYY-MM 或 YYYY-MM-DD'
  return '闭卷测试：只用你已掌握的知识。不联网，不搜索，不调用任何工具。' +
    item.question + '只返回 ' + format + '；不知道或没有把握时只返回 UNKNOWN。'
}

export function gradeKnowledge(item: KnowledgeItem, reply: string): KnowledgeVerdict {
  const answer = reply.trim()
  if (/^(?:unknown|不知道|不确定)$/i.test(answer)) return 'unknown'
  const match = /^(\d{4})(?:-(\d{2})(?:-(\d{2}))?)?$/.exec(answer)
  if (!match || match[1] === '0000' || (match[2] && (+match[2] < 1 || +match[2] > 12))) return 'format'
  if (item.date && !match[3]) return 'format'
  if (match[3]) {
    const parsed = new Date(answer + 'T00:00:00Z')
    if (!Number.isFinite(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== answer) return 'format'
  }
  return item.date ? answer === item.date ? 'correct' : 'wrong' : 'selfReported'
}
