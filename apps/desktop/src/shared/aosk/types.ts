import type { TurnOutcome, EngineId, Effort } from '@pixelsky/protocol'

export interface ExecutionRoute {
  engine: EngineId
  channel: string
  model: string | null
  effort: Effort | null
}

export type Mode = 'automatic' | 'hybrid' | 'staged'
export type Strategy = 'direct' | 'phased' | 'reviewed'
export type Preference = 'balanced' | 'economy' | 'quality'
export type FactOrigin = 'user' | 'history' | 'inferred' | 'model'
export interface SpecFact {
  kind: 'scope' | 'hard' | 'soft' | 'deliverable' | 'acceptance' | 'risk'
  text: string
  origin: FactOrigin
  ref: string
}
export interface Candidate {
  strategy: Strategy
  /** Structural estimates; actual calls, time and tokens come from engine receipts. */
  plannedTurns: number
  acceptanceGates: number
  independentReview: boolean
  score: number
  estimatedInput: [number, number]
  budgetPressure: boolean
  independentlyVerifiable: number
}
export type TaskState = 'ready' | 'running' | 'paused' | 'awaiting_verification' | 'failed' | 'cancelled' | 'completed'
export type StageState = 'pending' | 'running' | 'awaiting_verification' | 'failed' | 'verified' | 'unconfirmed'
export interface TaskSpecification {
  original: string
  goal: string
  instruction: string
  explicit: string[]
  inferred: string[]
  contextRefs: string[]
  acceptance: string[]
  /** Older v1 records may omit structured provenance. */
  facts?: SpecFact[]
  risk?: 'unknown' | 'elevated'
}
export interface Stage {
  id: string
  title: string
  dependsOn: string[]
  acceptance: string[]
  state: StageState
  attempt: number
  turnId: string | null
  /** Stable item ids in the native session record. */
  evidence: string[]
  spent: number | null
  priority?: number
  resources?: string[]
  execution?: ExecutionRoute
  /** An independently produced report tied to this attempt's native evidence. */
  review?: { model: string | null; callId?: string; reportId: string; evidence: string[] }
  requireReview?: boolean
}
export interface AuditEvent {
  seq: number
  at: number
  type: string
  stageId?: string
  turnId?: string
  evidence?: string[]
}
export interface PlanVersion {
  revision: number
  goal: string
  stages: Pick<
    Stage,
    'id' | 'title' | 'dependsOn' | 'acceptance' | 'resources' | 'priority' | 'requireReview' | 'execution'
  >[]
}
export interface Checkpoint {
  id: string
  at: number
  eventSeq: number
  revision: number
  goal: string
  stages: Stage[]
}
export interface Task {
  schemaVersion: 1
  id: string
  sessionId: string
  spec: TaskSpecification
  revision: number
  mode: Mode
  preference?: Preference
  state: TaskState
  stages: Stage[]
  budget: number | null
  budgetPolicy?: 'dispatch' | 'hard'
  /** Cumulative reported turn usage, including failed attempts. Null until a receipt arrives. */
  spent: number | null
  usageByTurn: Record<string, number>
  checkpoints: Checkpoint[]
  plans: PlanVersion[]
  events: AuditEvent[]
}
export type EditPlan =
  | { op: 'skip'; stageId: string }
  | { op: 'execution'; stageId: string; route: ExecutionRoute | null }
  | { op: 'insert'; title: string; after: string | null }
  | { op: 'split'; stageId: string; titles: string[] }
  | { op: 'merge'; stageId: string; nextId: string }
  | { op: 'configure'; stageId: string; priority: number; resources: string[] }
  | { op: 'alternate'; stageId: string; instruction: string }
export type Command =
  | { type: 'pause' | 'resume' | 'cancel' | 'checkpoint' | 'retry' }
  | { type: 'mode'; mode: Mode }
  | { type: 'budget'; tokens: number | null; policy?: 'dispatch' | 'hard' }
  | { type: 'dispatch'; stageId: string; turnId?: string }
  | { type: 'bind'; stageId: string; turnId: string }
  | { type: 'dispatchRejected'; stageId: string }
  | { type: 'finish'; stageId: string; turnId: string; outcome: TurnOutcome; evidence: string[]; tokens?: number }
  | { type: 'verify'; stageId: string; evidence: string[] }
  | { type: 'reviewReceipt'; stageId: string; model: string | null; callId: string; reportId: string; evidence: string[] }
  | { type: 'restore'; checkpointId: string }
  | { type: 'replan'; goal: string }
  | { type: 'adoptPlan'; titles: string[] }
  | { type: 'selectPlan'; strategy: Strategy }
  | { type: 'preference'; preference: Preference }
  | { type: 'editPlan'; revision: number; edit: EditPlan }
export type CreateTask = {
  execution?: ExecutionRoute
  id: string
  sessionId: string
  goal: string
  now: number
  mode?: Mode
  budget?: number | null
  budgetPolicy?: 'dispatch' | 'hard'
  preference?: Preference
  strategy?: Strategy
}
