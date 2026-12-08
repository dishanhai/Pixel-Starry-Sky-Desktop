import type { AiProblem, AiSource, AiUsage, AoskModelCheckpoint, AoskModelRequest, AoskModelResult, AoskRole } from './ai'

export interface AoskCallReceipt {
  id: string
  role: AoskRole
  source: AiSource
  requestedModel: string
  requestedEffort?: AoskModelRequest['effort']
  reportedModel?: string | null
  userItemId?: string
  startedAt: number
  settledAt?: number
  status: 'running' | 'succeeded' | 'failed' | 'cancelled' | 'unknown'
  usage?: AiUsage | null
  problem?: AiProblem
  failureStage?: 'response' | 'parse'
  checkpoint?: AoskModelCheckpoint
  timeline?: Partial<Record<AoskModelCheckpoint | 'triggered' | 'settled' | 'published', number>>
  publicResponse?: string
  detail?: string
  messageId?: string
  messageIds?: string[]
  delivery?: 'published' | 'already_published' | 'rate_limited' | 'no_material_finding' | 'scope_changed' | 'failed'
}

export interface AoskCorrectionReceipt {
  id: string
  messageId: string
  at: number
  mode: 'user' | 'automatic'
  phase: 'authorized' | 'submitted' | 'received' | 'executed' | 'verifying' | 'resolved' | 'escalated'
  timeline?: Partial<Record<AoskCorrectionReceipt['phase'], number>>
  turnId?: string
  failedCheckId?: string
  expectedCommand?: string
  userItemId?: string
  outcome?: string
  notification?: 'pending' | 'sent' | 'scope_changed'
  evidenceIds: string[]
  verificationIds?: string[]
}

export interface AoskSupervisionPolicy {
  interval: 6000 | 15000 | 30000 | 60000
  minimumLevel: 1 | 2 | 3
  effort: 'low' | 'medium' | 'high' | null
  tokenBudget: number | null
  automatic: boolean
}

export const DEFAULT_SUPERVISION_POLICY: AoskSupervisionPolicy = {
  interval: 15000, minimumLevel: 2, effort: null, tokenBudget: null, automatic: false,
}

export interface AoskEnvelope {
  retentionDays?: number
  updatedAt?: number
  revision: number
  data: unknown
}

/** ref addresses a host item, turn or approval. Raw content stays in the native session. */
export interface AoskTrace {
  at: number
  type: string
  ref: string
  detail: string
}

export interface AoskStorageBridge {
  assess(sessionId: string, request: AoskModelRequest): Promise<AoskModelResult>
  cancelAssessment(sessionId: string, requestId: string): Promise<void>
  reply(sessionId: string, messageId: string, text: string): Promise<AoskModelResult>
  calls(sessionId: string, includeResponses?: boolean): Promise<AoskCallReceipt[]>
  policy(sessionId: string): Promise<AoskSupervisionPolicy>
  setPolicy(sessionId: string, policy: AoskSupervisionPolicy): Promise<AoskSupervisionPolicy>
  corrections(sessionId: string): Promise<AoskCorrectionReceipt[]>
  correct(sessionId: string, messageId: string): Promise<AoskCorrectionReceipt | null>
  recheck(sessionId: string, incidentId: string, markFalsePositive: boolean): Promise<boolean>
  workspace(sessionId: string): Promise<import('../aosk/assessment/write-observation').AoskScopeBinding>
  bindWorkspace(sessionId: string, kind: 'workspace' | 'grant' | 'clear'): Promise<import('../aosk/assessment/write-observation').AoskScopeBinding>
  inspectWrites(sessionId: string, itemIds: string[]): Promise<import('../aosk/assessment/write-observation').WriteObservations>
  export(sessionId: string): Promise<string | null>
  memories(sessionId: string): Promise<AoskMemory[]>
  watch(sessionId: string, mounted: boolean): Promise<void>
  retention(sessionId: string, days: number, revision: number): Promise<void>
  clear(sessionId: string, revision: number): Promise<void>
  abandon(sessionId: string, taskId: string, clientId: string, revision: number): Promise<number>
  dispatch(
    sessionId: string,
    input: import('@pixelsky/protocol').MessageInput,
    revision: number,
  ): Promise<import('@pixelsky/protocol').SendReceipt>
  load(sessionId: string): Promise<AoskEnvelope | null>
  onChanged(callback: (sessionId: string, revision: number) => void): () => void
  save(sessionId: string, data: unknown, revision: number): Promise<number>
  trace(sessionId: string): Promise<AoskTrace[]>
  acknowledgements(sessionId: string): Promise<string[]>
  acknowledge(sessionId: string, key: string): Promise<void>
}

export interface AoskMemory {
  sessionId: string
  taskId: string
  goal: string
  at: number
  evidence: string[]
}
