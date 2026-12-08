import type { Item } from '@pixelsky/protocol'
import type { Stage } from '..'
import type { AoskEvidence, AoskEntry } from '../../types/ai'
import { commandScope, outstandingFailures, turnItems } from '../observe'
import { stripAcceptanceLabel } from '../planning'
import { publicEvidence } from './evidence'

interface Check {
  id: string
  criterion: string
  receipt: AoskEvidence
}

/** Fail closed on compound, subjective, truncated or out-of-stage evidence. */
export function exactChecks(stage: Stage, items: readonly Item[]): Check[] {
  if (!stage.turnId || !stage.acceptance.length || stage.acceptance.length > 12) return []
  const turn = turnItems(items, stage.turnId)
  // Recheck the native turn, not just saved success ids. Older projected stages
  // may already have discarded a failure from a different workspace.
  if (!turn.length || outstandingFailures(turn).size) return []
  const allowed = new Set(stage.evidence)
  const checks: Check[] = []
  for (const [index, criterion] of stage.acceptance.entries()) {
    const value = stripAcceptanceLabel(criterion)
    const command =
      /^(?:运行\s*|执行\s*|run\s+)?\x60([^\x60\n]+)\x60\s*(?:成功|通过|退出码\s*(?:为|=)?\s*0|(?:passes|succeeds|exits? (?:with )?(?:code )?0))?[.。]?$/i.exec(
        value,
      )
    const reply =
      /^(?:仅(?:返回|回复|输出)|(?:reply|return|output) exactly)\s*[:：]?\s*\x60([^\x60\n]+)\x60[.。]?$/i.exec(value)
    const receipts = new Map<string, Item>()
    if (command) {
      for (const i of turn) {
        if (i.kind !== 'command' || i.command?.trim() !== command[1]) continue
        const scope = commandScope(i)
        if (!scope) return []
        receipts.set(scope, i)
      }
    } else if (reply) {
      const item = turn.findLast(i => i.kind === 'assistant' && i.status === 'completed' && i.text.trim() === reply[1])
      if (item) receipts.set('reply', item)
    }
    if (!receipts.size) return []
    let n = 0
    for (const item of receipts.values()) {
      if (
        !allowed.has(item.id) ||
        item.cut ||
        (item.kind === 'command' && (item.status !== 'completed' || item.exitCode !== 0))
      )
        return []
      const record = publicEvidence(item)
      const id = 'acceptance-' + index + (n ? '-' + n : '')
      if (!record || allowed.has(id) || checks.length === 12) return []
      checks.push({ id, criterion, receipt: { ...record, kind: 'checkPassed' } })
      n++
    }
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
