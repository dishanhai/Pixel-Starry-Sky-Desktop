export type AoskInspectorReading =
  | { status: 'none' | 'unavailable' }
  | {
      status: 'confirmed'
      revision: number
      updatedAt: number | null
      supervise: boolean
      distill: boolean
      rules?: { at: number; evidenceCount: number; findingCount: number }
      task: {
        state: string
        mode: string
        revision: number
        goal: string
        verified: number
        total: number
        budget: number | null
        spent: number | null
        current: { title: string; state: string } | null
        checkpoint: { at: number; revision: number } | null
      } | null
      supervision: { model: string | null; requestedModel: string | null; at: number; findings: number; needsUser: number } | null
      refinement: { model: string | null; requestedModel: string | null; at: number } | null
    }

export interface AoskInspectorBridge {
  subscribe(sessionId: string, subscription: string, enabled: boolean): Promise<void>
  onReading(callback: (subscription: string, reading: AoskInspectorReading) => void): () => void
}
