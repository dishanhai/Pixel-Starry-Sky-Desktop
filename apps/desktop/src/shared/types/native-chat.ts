export type NativeChatTurn = { role: 'user' | 'assistant'; content: string }
export const NATIVE_CHAT_EFFORTS = ['none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'] as const
export type NativeChatEffort = typeof NATIVE_CHAT_EFFORTS[number]
export type NativeChatSpeed = 'default' | 'fast' | 'ultrafast'
export type NativeChatTool = 'web_search' | 'image_generation' | 'text_only'
export type NativeChatReadFiles = { id: string; names: string[] }
export type NativeChatModel = { id: string; name: string; efforts?: NativeChatEffort[]; speeds?: NativeChatSpeed[] }
export function nativeChatSpeeds(model?: NativeChatModel): readonly NativeChatSpeed[] {
  return ['default', ...(model?.speeds ?? [])]
}
export const MAX_BENCHMARK_CONCURRENCY = 4
export function nativeChatEfforts(mode: NativeChatMode, model?: NativeChatModel): readonly NativeChatEffort[] {
  if (!model) return []
  return model.efforts ?? (mode === 'codex' ? ['low', 'medium', 'high'] : [])
}
export type NativeChatUsage = { input: number; output: number; total: number }
export type NativeChatReply = { text: string; usage?: NativeChatUsage; speed?: NativeChatSpeed }
export type NativeChatConnection = { account: string; models: NativeChatModel[]; plan?: string } | null
export type NativeChatMode = 'codex' | 'chat'

// Match published model IDs, not UI labels. The account catalog still controls access.
export function nativeChatModels(models: NativeChatModel[], mode: NativeChatMode): NativeChatModel[] {
  return models.filter(({ id }) => mode === 'chat'
    ? id === 'chat-latest'
    : mode === 'codex' && /^(?:gpt-6(?:\.\d+)?-(?:astra|sol|terra|luna)|gpt-5\.6-(?:sol|terra))$/.test(id))
}

export const NATIVE_CHAT_TIMEOUT_MS = 180_000
export const NATIVE_CHAT_VISUAL_TIMEOUT_MS = 8 * 60_000
export const NATIVE_CHAT_DEADLINE_ERROR = 'NATIVE_CHAT_DEADLINE_EXCEEDED'

export type NativeChatRequest = { mode: NativeChatMode; id: string; account: string; model: string; turns: NativeChatTurn[]; effort?: NativeChatEffort; speed?: NativeChatSpeed; tool?: NativeChatTool; readOnlyFilesId?: string; benchmark?: { runId: string; kind?: 'visual' } }
