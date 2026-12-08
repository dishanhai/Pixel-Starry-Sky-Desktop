import { useRef, useState } from 'react'
import { Send } from 'lucide-react'
import { Select } from '@/ui/Select'
import { useI18n } from '@/i18n/I18nProvider'
import { cleanIpcError } from '@/features/account/useStore'
import { bridge, getEngineState, useEngineState } from '@/features/engine/store'
import { codexHandoffPrompt, codexHandoffTarget, MAX_HANDOFF_LENGTH, queueCodexPrompt } from './promptHandoffCore'

export function CodexPromptHandoff({ text }: { text: string }) {
  const { locale } = useI18n()
  const zh = locale.startsWith('zh')
  const label = (zhText: string, en: string) => zh ? zhText : en
  const [open, setOpen] = useState(false)
  const [draft, setDraft] = useState('')
  const [target, setTarget] = useState('')
  const [query, setQuery] = useState('')
  const [sending, setSending] = useState(false)
  const [status, setStatus] = useState('')
  const [error, setError] = useState('')
  const pending = useRef(false)
  const attempt = useRef<{ target: string; text: string; id: string } | null>(null)
  const sessions = useEngineState(s => open ? s.sessions : null)
  const snapshots = useEngineState(s => open ? s.snapshots : null)
  if (!bridge || !text.trim()) return null
  const engine = bridge
  const records = (sessions ?? []).map(({ record }) => snapshots?.[record.id]?.record ?? record).filter(codexHandoffTarget)
  const term = query.trim().toLowerCase()
  const options = records
    .filter(record => record.id === target || !term || (record.title + ' ' + record.cwd).toLowerCase().includes(term))
    .map(record => ({
      value: record.id,
      label: record.title || label('未命名对话', 'Untitled conversation'),
      description: record.cwd,
    }))
  const selection = records.find(record => record.id === target)
  const validPrompt = !!draft.trim() && draft.trim().length <= MAX_HANDOFF_LENGTH

  async function send() {
    if (!target || !validPrompt || pending.current) return
    pending.current = true
    setSending(true)
    setError('')
    const state = getEngineState()
    const latest = state.snapshots[target]?.record ?? state.sessions.find(session => session.record.id === target)?.record
    const prompt = draft.trim()
    if (attempt.current?.target !== target || attempt.current.text !== prompt)
      attempt.current = { target, text: prompt, id: crypto.randomUUID() }
    const genericError = label('未能提交到指定 Codex 对话。', 'Could not submit to the selected Codex conversation.')
    try {
      const request = queueCodexPrompt(latest, prompt, attempt.current.id, (id, input) => engine.send(id, input))
      if (!request) throw new Error(label('该 Codex 对话已不可发送。请重新选择。', 'That Codex conversation is no longer available. Select another.'))
      const receipt = await request
      if (receipt.status === 'cancelled') throw new Error(genericError)
      const destination = latest?.title || label('未命名对话', 'Untitled conversation')
      setStatus(label('已提交到：', 'Submitted to: ') + destination)
      setOpen(false)
      attempt.current = null
    } catch (cause) {
      setError(cleanIpcError(cause, genericError))
    } finally {
      pending.current = false
      setSending(false)
    }
  }

  const action = label('发送到 Codex', 'Send to Codex')
  const chooseConversation = label('目标 Codex 对话', 'Destination Codex conversation')
  return (
    <div className="mt-1 grid justify-items-end gap-2">
      {!open && (
        <button type="button" className="inline-flex items-center gap-1.5 rounded-md px-2 py-1 text-xs text-fg-muted hover:bg-subtle hover:text-fg"
          onClick={() => { setDraft(codexHandoffPrompt(text)); setQuery(''); setTarget(''); setStatus(''); setError(''); setOpen(true) }}>
          <Send size={13} aria-hidden="true" />{action}
        </button>
      )}
      {status && <span role="status" className="text-xs text-fg-muted">{status}</span>}
      {open && (
        <div className="grid w-full min-w-0 gap-2 rounded-xl border border-line-card bg-sidebar p-3 text-sm">
          <strong>{action}</strong>
          <p className="text-xs text-fg-muted">
            {label(
              '仅将下方文字作为新消息提交。Codex 将沿用目标对话的模型和权限；忙碌时进入该对话的队列。',
              'Only the text below is submitted as a new message. Codex keeps the destination conversation’s model and permissions and queues it if busy.',
            )}
          </p>
          <textarea aria-label={label('待发送提示词', 'Prompt to send')} value={draft} onChange={e => setDraft(e.target.value)}
            disabled={sending} rows={4} className="w-full resize-y rounded-md border border-line-card bg-app p-2" />
          {draft.trim().length > MAX_HANDOFF_LENGTH && <p role="alert" className="text-xs text-fg-muted">
            {label('提示词超过 64,000 字符，请缩短后再发送。', 'Shorten the prompt to 64,000 characters or fewer.')}
          </p>}
          <input aria-label={chooseConversation} value={query} onChange={e => setQuery(e.target.value)} disabled={sending || !records.length}
            placeholder={label('搜索对话标题或项目路径', 'Search conversations by title or project path')}
            className="w-full rounded-md border border-line-card bg-app px-2 py-1.5" />
          <Select label={chooseConversation} value={target} onChange={setTarget} options={options}
            placeholder={options.length ? label('选择对话', 'Select a conversation') : label('没有可用的 Codex 对话', 'No available Codex conversations')}
            disabled={sending || !options.length} className="w-full" />
          {error && <p role="alert" className="text-xs text-fg">{error}</p>}
          <div className="flex flex-wrap justify-end gap-2">
            <button type="button" className="rounded-md px-3 py-1.5 hover:bg-subtle" disabled={sending}
              onClick={() => setOpen(false)}>{label('取消', 'Cancel')}</button>
            <button type="button" className="rounded-md bg-accent px-3 py-1.5 text-white disabled:opacity-40"
              disabled={sending || !selection || !validPrompt}
              onClick={() => void send()}>{sending ? label('提交中…', 'Submitting…') : label('确认发送', 'Confirm send')}</button>
          </div>
        </div>
      )}
    </div>
  )
}
