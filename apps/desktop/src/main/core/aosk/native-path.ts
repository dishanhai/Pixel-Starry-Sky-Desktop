import { createHash } from 'node:crypto'
import type { Item } from '@pixelsky/protocol'
import { incidentFingerprint } from '../../../shared/aosk/assessment/incidents'
import { ruleFindings } from '../../../shared/aosk/assessment/supervision'
import type { WorkspaceScopeResolver } from './path-scope'

/** Evaluate the completed write on its execution host, where symlinks and path permissions are meaningful. */
export function nativePathAlerts(
  item: Extract<Item, { kind: 'file_change' }>,
  scope: WorkspaceScopeResolver,
  context: { language: 'zh' | 'en'; userItemId?: string; taskId?: string; planRevision?: number },
): Extract<Item, { kind: 'aosk' }>[] {
  const refs = new Set([item.id])
  const writes = scope.observe([item], refs)
  const at = Date.now()
  const { language, taskId = 'session', planRevision, userItemId } = context
  return ruleFindings([item], refs, language, writes)
    .filter(entry => entry.write?.sensitive)
    .map(entry => {
      const fingerprint = incidentFingerprint(
        {
          role: 'supervise',
          id: item.id,
          goal: '',
          at,
          model: 'L0',
          usage: null,
          entries: [],
          taskId,
          planRevision,
          userItemId,
        },
        entry,
      )
      return {
        kind: 'aosk',
        role: 'rule',
        level: 3,
        at,
        userItemId,
        id: 'aosk-rule-' + createHash('sha256').update(fingerprint).digest('hex').slice(0, 32),
        evidenceIds: entry.evidenceIds,
        text: entry.text,
        recommendation: entry.finding?.recommendation,
      }
    })
}
