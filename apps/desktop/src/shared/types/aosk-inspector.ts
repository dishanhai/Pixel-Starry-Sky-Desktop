export type AoskInspectorReading =
  | { status: 'none' | 'unavailable' }
  | {
      status: 'confirmed'
      revision: number
      updatedAt: number | null
      supervise: boolean
      distill: boolean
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
      supervision: { model: string; at: number; findings: number; needsUser: number } | null
      refinement: { model: string; at: number } | null
    }

export interface AoskInspectorBridge {
  subscribe(sessionId: string, subscription: string, enabled: boolean): Promise<void>
  onReading(callback: (subscription: string, reading: AoskInspectorReading) => void): () => void
}
