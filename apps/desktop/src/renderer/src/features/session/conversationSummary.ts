import type { Item } from '@pixelsky/protocol'
import { CONVERSATION_SUMMARY_LIMIT } from '../../../../shared/types/ai'

const OMITTED = '[Some earlier or oversized conversation text was omitted.]'
const HIDDEN = '[redacted]'

function redactText(text: string): string {
  return text
    .replace(/(\b(?:authorization|api[_-]?key|access[_-]?token|refresh[_-]?token|password)\b["']?\s*[:=]\s*["']?(?:Bearer\s+)?)[^\s"';,]+/gi, '$1' + HIDDEN)
    .replace(/\b(?:sk-[A-Za-z0-9_-]{16,}|gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,})\b/g, HIDDEN)
    .replace(/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g, HIDDEN)
}

export function conversationSummaryInput(items: readonly Item[], limit = CONVERSATION_SUMMARY_LIMIT) {
  const messages = items.flatMap(item =>
    (item.kind === 'user' || item.kind === 'assistant') && item.text.trim()
      ? [`${item.kind === 'user' ? 'User' : 'Assistant'}:\n${redactText(item.text)}`]
      : [],
  )
  const full = messages.join('\n\n')
  if (full.length <= limit) return { transcript: full, partial: false, included: messages.length, total: messages.length }
  const budget = limit - OMITTED.length - 2
  if (budget < 1) return { transcript: '', partial: true, included: 0, total: messages.length }
  const recent: string[] = []
  let used = 0
  for (let i = messages.length - 1; i >= 0; i--) {
    const message = messages[i]!
    if (used + message.length > budget) {
      if (!recent.length)
        recent.push(message.slice(-budget).replace(/^[\uDC00-\uDFFF]/, ''))
      break
    }
    recent.unshift(message)
    used += message.length + 2
  }
  return {
    transcript: [OMITTED, ...recent].join('\n\n'),
    partial: true, included: recent.length, total: messages.length,
  }
}
