import { useRef, useState } from 'react'
import { tr } from '@/i18n/core'
import { channelActions, channelsLive, useChannels } from '@/features/channels/store'
import { setPage } from '@/features/layout/page'
import type { Task } from '../../../../../shared/aosk'
import { channelDraft, localAgents } from './flowDraft'

export interface FlowReference {
  channelId: string
  messageId: string
}
export function ChannelHandoff({
  projectId,
  makeTask,
  link,
  onLink,
  onNavigate,
  disabled = false,
}: {
  projectId: string
  makeTask: () => Task
  link?: FlowReference
  onLink: (r: FlowReference) => Promise<void>
  onNavigate?: () => void
  disabled?: boolean
}) {
  const [channelId, setChannelId] = useState('')
  const [picked, setPicked] = useState<string[]>([])
  const [busy, setBusy] = useState(false)
  const sending = useRef(false)
  const [error, setError] = useState('')
  const [created, setCreated] = useState<FlowReference>()
  const ref = link ?? created
  const channels = useChannels(s => s.channels),
    members = useChannels(s => s.members)
  const message = useChannels(s => (ref ? s.messages[ref.channelId]?.find(m => m.id === ref.messageId) : undefined))
  const options = channels.filter(c => localAgents(c, members, projectId).length >= 2)
  const channel = options.find(c => c.id === channelId)
  const flow = message?.kind === 'message' ? message.flow : null
  if (!channelsLive) return null
  async function create() {
    if (!channel || sending.current || disabled) return
    sending.current = true
    setBusy(true)
    setError('')
    try {
      const action = channelDraft(makeTask(), channel, members, projectId, picked)
      const messageId = await channelActions.flow(channel.id, action)
      const r = { channelId: channel.id, messageId }
      setCreated(r)
      await onLink(r)
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      sending.current = false
      setBusy(false)
    }
  }
  return (
    <details className="rounded border border-line-card p-2 text-meta">
      <summary className="cursor-pointer">{tr('aoskPlan.channelDraft')}</summary>
      {ref ? (
        <div className="mt-2 grid gap-2">
          <button
            type="button"
            className="text-accent-fg"
            onClick={() => {
              onNavigate?.()
              setPage('channels')
              void channelActions.focusMessage(ref.channelId, ref.messageId, 0).catch(e => setError(String(e)))
            }}
          >
            {tr('aoskPlan.flowOpen')}
          </button>
          {flow && (
            <>
              <p>
                {flow.title} · {tr(`channels.flow.status.${flow.status}`)}
              </p>
              {flow.steps.map(s => (
                <div key={s.id}>
                  <p>
                    {s.title} ·{' '}
                    {tr(
                      `channels.flow.step.${s.status === 'pending' ? 'notStarted' : s.status === 'asking' ? 'askingAny' : s.status}`,
                    )}
                  </p>
                  {s.result && (
                    <p>
                      {s.result.verdict} {s.result.summary} {s.result.open?.join(' · ')}
                    </p>
                  )}
                </div>
              ))}
            </>
          )}
        </div>
      ) : (
        <div className="mt-2 grid gap-2">
          <span>{tr('aoskPlan.flowHint')}</span>
          {options.length ? (
            <label>
              {tr('aoskPlan.channelPick')}{' '}
              <select
                value={channelId}
                disabled={busy || disabled}
                onChange={e => {
                  setChannelId(e.target.value)
                  setPicked([])
                }}
              >
                <option value="">—</option>
                {options.map(c => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </label>
          ) : (
            <span>{tr('aoskPlan.noChannel')}</span>
          )}
          {channel && (
            <fieldset disabled={busy || disabled}>
              <legend>{tr('aoskPlan.eligible')}</legend>
              {localAgents(channel, members, projectId).map(m => (
                <label key={m.id} className="mr-3 inline-flex items-center gap-1">
                  <input
                    type="checkbox"
                    checked={picked.includes(m.id)}
                    onChange={e => setPicked(v => (e.target.checked ? [...v, m.id] : v.filter(x => x !== m.id)))}
                  />
                  {m.name}
                </label>
              ))}
            </fieldset>
          )}
          {channel && (
            <button
              type="button"
              disabled={busy || disabled || picked.length < 2}
              className="justify-self-start rounded bg-hover px-2 py-1 disabled:opacity-50"
              onClick={() => void create()}
            >
              {tr('aoskPlan.channelDraft')}
            </button>
          )}
        </div>
      )}
      {error && (
        <p role="alert" className="text-danger">
          {error}
        </p>
      )}
    </details>
  )
}
