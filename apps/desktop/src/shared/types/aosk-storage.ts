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
  archive(sessionId: string): Promise<unknown[]>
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
  save(sessionId: string, data: unknown, revision: number): Promise<number>
  trace(sessionId: string): Promise<AoskTrace[]>
}

export interface AoskMemory {
  sessionId: string
  taskId: string
  goal: string
  at: number
  evidence: string[]
}
