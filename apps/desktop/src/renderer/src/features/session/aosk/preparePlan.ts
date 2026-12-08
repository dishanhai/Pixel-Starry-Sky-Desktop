import type { AoskMemory } from '../../../../../shared/types/aosk-storage'
import type { AoskModelRequest, AoskModelResult, AoskEvidence } from '../../../../../shared/types/ai'
import type { SessionSnapshot } from '@pixelsky/protocol'
import { recentEvidence } from './evidence'
import { reportModelFields, type Report } from './record'

type Assess = (
  req: Pick<AoskModelRequest, 'role' | 'goal' | 'evidence' | 'language'>,
  signal: AbortSignal,
) => Promise<AoskModelResult>

export async function preparePlan(
  goal: string,
  snapshot: SessionSnapshot | null,
  memories: AoskMemory[],
  language: 'zh' | 'en',
  assess: Assess,
  signal: AbortSignal,
) {
  const evidence: AoskEvidence[] = [
    ...recentEvidence(snapshot),
    ...memories.map(m => ({
      id: 'history:' + m.taskId,
      text: 'Previously accepted project task (historical context only): ' + m.goal,
    })),
  ]
  const reports: Report[] = []
  for (const role of ['intent', 'plan'] as const) {
    const out = await assess({ role, goal, evidence, language }, signal)
    signal.throwIfAborted()
    if (!out.ok) throw Error(out.detail || out.problem)
    const report: Report = {
      id: crypto.randomUUID(),
      role,
      goal,
      at: Date.now(),
      ...reportModelFields(out),
      usage: out.usage,
      entries: out.entries,
    }
    reports.push(report)
    if (role === 'intent') {
      for (const [n, entry] of out.entries.slice(0, 6).entries()) {
        evidence.push({
          id: `report:${report.id}:${n}`,
          text: 'Advisory intent assessment: ' + entry.text.slice(0, 480),
        })
      }
    }
  }
  return { reports, stages: reports[1].entries.filter(e => e.kind === 'stage').map(e => e.text) }
}
