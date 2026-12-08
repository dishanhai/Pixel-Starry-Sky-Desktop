import type { Item } from '@pixelsky/protocol'
import type { Stage } from '..'
import type { AoskEvidence, AoskEntry } from '../../types/ai'
import { publicEvidence } from './evidence'

interface Check {
  id: string
  criterion: string
  receipt: AoskEvidence
}

/** Fail closed on compound, subjective, truncated or out-of-stage evidence. */
export function exactChecks(stage: Stage, items: readonly Item[]): Check[] {
  if (!stage.acceptance.length || stage.acceptance.length > 12) return []
  const allowed = new Set(stage.evidence)
  const bound = items.filter(i => allowed.has(i.id) && !i.cut)
  const checks: Check[] = []
  for (const [index, criterion] of stage.acceptance.entries()) {
    const value = criterion.trim().replace(/^(?:验收(?:条件)?|acceptance(?: criterion)?)\s*[:：]\s*/i, '')
    const command =
      /^(?:运行\s*|执行\s*|run\s+)?\x60([^\x60\n]+)\x60\s*(?:成功|通过|退出码\s*(?:为|=)?\s*0|(?:passes|succeeds|exits? (?:with )?(?:code )?0))?[.。]?$/i.exec(
        value,
      )
    const reply =
      /^(?:仅(?:返回|回复|输出)|(?:reply|return|output) exactly)\s*[:：]?\s*\x60([^\x60\n]+)\x60[.。]?$/i.exec(value)
    const item = command
      ? bound.findLast(
          i => i.kind === 'command' && i.command.trim() === command[1] && i.status === 'completed' && i.exitCode === 0,
        )
      : reply
        ? bound.findLast(i => i.kind === 'assistant' && i.status === 'completed' && i.text.trim() === reply[1])
        : undefined
    const record = item && publicEvidence(item)
    if (!record) return []
    const id = 'acceptance-' + index
    if (allowed.has(id)) return []
    checks.push({ id, criterion, receipt: { ...record, kind: 'checkPassed' } })
  }
  return checks
}

export function reviewEvidence(checks: Check[], prior: AoskEvidence[]): AoskEvidence[] {
  if (!checks.length) return prior
  const receipts = new Map(checks.map(c => [c.receipt.id, c.receipt]))
  return [
    ...prior.filter(e => !receipts.has(e.id) && !checks.some(c => c.id === e.id)).slice(-12),
    ...receipts.values(),
    ...checks.map(c => ({ id: c.id, text: c.criterion })),
  ]
}

export function acceptedReceipts(checks: Check[], entries: AoskEntry[]): string[] {
  if (!checks.length || entries.some(e => ['risk', 'failure', 'pending', 'proposal'].includes(e.kind))) return []
  if (
    !checks.every(c =>
      entries.some(
        e =>
          e.origin === 'model' &&
          e.kind === 'decision' &&
          e.confidence >= 0.9 &&
          e.evidenceIds.includes(c.id) &&
          e.evidenceIds.includes(c.receipt.id),
      ),
    )
  )
    return []
  return [...new Set(checks.map(c => c.receipt.id))]
}
