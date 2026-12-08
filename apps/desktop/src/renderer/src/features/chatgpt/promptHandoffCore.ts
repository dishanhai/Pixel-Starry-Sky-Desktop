import type { MessageInput, SendReceipt, SessionRecord } from '@pixelsky/protocol'
import { stripReplyBitmaps } from '../../../../shared/types/response-images'

export const MAX_HANDOFF_LENGTH = 64_000

export function codexHandoffTarget(record: SessionRecord): boolean {
  return record.engine === 'codex' && (record.nextEngine ?? 'codex') === 'codex' &&
    !record.archivedAt && !record.branch?.copyRemoved && !record.tui && !record.dot
}

export function codexHandoffPrompt(response: string): string {
  return stripReplyBitmaps(response).trim()
}

export function queueCodexPrompt(
  record: SessionRecord | undefined,
  text: string,
  clientMessageId: string,
  send: (id: string, input: MessageInput) => Promise<SendReceipt>,
): Promise<SendReceipt> | null {
  const prompt = text.trim()
  if (!record || !codexHandoffTarget(record) || !prompt || prompt.length > MAX_HANDOFF_LENGTH) return null
  return send(record.id, {
    text: prompt,
    clientMessageId,
    attachments: [],
    settings: {
      engine: 'codex',
      model: record.model,
      effort: record.effort,
      platform: record.platform ?? null,
      provider: record.provider ?? null,
    },
  })
}
