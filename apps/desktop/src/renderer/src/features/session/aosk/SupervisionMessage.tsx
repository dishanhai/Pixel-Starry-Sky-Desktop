import { Button } from '@/ui'
import { useStatusFlash } from '@/ui/useStatusFlash'
import { useEffect, useState, type FormEvent } from 'react'
import { MessageSquare, ShieldAlert, ShieldCheck } from 'lucide-react'
import type { Item } from '@pixelsky/protocol'
import { tr } from '@/i18n/core'
import { navigateToItem } from '@/features/search/navigation'
import { machineOf } from '@/features/machines/store'
import { useEngineState } from '@/features/engine'

const action = 'h-auto min-h-7 whitespace-normal px-2.5 py-1 text-meta'
const owners = new WeakMap<readonly Item[], string | undefined>()
function latestUser(items?: readonly Item[]) {
  if (!items) return
  if (!owners.has(items)) owners.set(items, items.findLast(item => item.kind === 'user' && item.mode !== 'guidance')?.id)
  return owners.get(items)
}

export function SupervisionMessage({ item, sessionId }: { item: Extract<Item, { kind: 'aosk' }>; sessionId?: string | null }) {
  const api = sessionId && machineOf(sessionId) === 'local' ? window.pixelsky?.aosk : undefined
  const [acknowledgement, setAcknowledgement] = useState<{ id: string; sessionId: string; read: boolean }>()
  const [reply, setReply] = useState(false)
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [submission, setSubmission] = useState<string>()
  const currentUser = useEngineState(state => sessionId ? latestUser(state.snapshots[sessionId]?.items) : undefined)
  const canVerify = useEngineState(state => {
    const record = sessionId ? state.snapshots[sessionId]?.record : undefined
    return record?.engine === 'codex' && record.permissionMode === 'plan'
  })
  const correctionResult = useEngineState(state => sessionId && submission ? state.snapshots[sessionId]?.items
    .findLast(item => item.kind === 'aosk' && (item.id === submission + '-verified' || item.id === submission + '-escalated'))?.id : undefined)
  const submitted = !!submission && !correctionResult
  const mayReply = !!api && !!currentUser && currentUser === item.userItemId && item.role !== 'reply'
  const knownRead = acknowledgement?.id === item.id && acknowledgement.sessionId === sessionId ? acknowledgement.read : undefined
  const reading = !!api && item.level === 3 && knownRead === undefined
  const read = knownRead === true
  const status = useStatusFlash(read ? 'read' : submitted ? 'submitted' : reading ? 'loading' : 'unread')
  useEffect(() => {
    if (!sessionId || !api || item.level !== 3) return
    let alive = true
    void api.acknowledgements(sessionId).then(keys => {
      if (alive) setAcknowledgement({ id: item.id, sessionId, read: keys.includes(item.id) })
    }).catch(() => {
      if (alive) setAcknowledgement({ id: item.id, sessionId, read: false })
    })
    return () => { alive = false }
  }, [api, sessionId, item.id, item.level])
  const submit = async (event: FormEvent) => {
    event.preventDefault()
    if (!api || !sessionId || !mayReply || !text.trim() || busy) return
    setBusy(true)
    setError('')
    try {
      const result = await api.reply(sessionId, item.id, text)
      if (!result.ok) throw Error(result.detail || result.problem)
      setText('')
      setReply(false)
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason))
    } finally {
      setBusy(false)
    }
  }
  const label = tr(item.role === 'reply' ? 'aosk.message.userReply' : `aosk.message.${item.role}`)
  const urgent = item.level === 3 && !read && !reading
  const mayCorrect = mayReply && canVerify && item.level >= 2 && item.role !== 'correction' && !correctionResult?.endsWith('-verified')
  const correctionPrimary = mayCorrect && item.needsCorrection && !submitted
  const Icon = item.role === 'reply' ? MessageSquare : urgent ? ShieldAlert : ShieldCheck
  const correctionButton = (variant: "primary" | "outline") => (
    <Button variant={variant} className={action} disabled={busy || submitted} onClick={() => {
      if (!api || !sessionId) return
      setBusy(true)
      setError('')
      void api.correct(sessionId, item.id).then(receipt => { if (receipt) setSubmission(receipt.id) })
        .catch(reason => setError(reason instanceof Error ? reason.message : String(reason)))
        .finally(() => setBusy(false))
    }}>{tr('aosk.correction.request')}</Button>
  )
  return (
    <article data-aosk-message={item.role} className="rounded-lg border border-line-subtle bg-surface px-3 py-2 text-ui">
      {api && sessionId && item.role !== "reply" && (mayReply || urgent) && (
        <div data-supervision-actions className="mb-2 flex flex-wrap items-center gap-1.5 border-b border-line-subtle pb-2">
          {correctionPrimary && correctionButton("primary")}
          {urgent && <Button className={action} variant={correctionPrimary ? "outline" : "primary"}
            onClick={() => void api.acknowledge(sessionId, item.id)
              .then(() => setAcknowledgement({ id: item.id, sessionId, read: true })).catch(() => setError(tr('aosk.alert.ackError')))}>
            {tr('aosk.alert.dismiss')}
          </Button>}
          {mayReply && <Button className={action} variant={urgent || correctionPrimary || reply ? "outline" : "primary"}
            onClick={() => setReply(!reply)} aria-expanded={reply}>{tr('aosk.message.reply')}</Button>}
          {mayCorrect && !correctionPrimary && correctionButton("outline")}
        </div>
      )}
      <div className="flex min-w-0 items-center gap-2 text-meta text-fg-muted">
        <span ref={status} className={urgent ? "shrink-0 text-warn-fg" : "shrink-0"}><Icon size={14} aria-hidden /></span>
        <strong className="font-medium text-fg">{label}</strong>
        {item.model && <span className="truncate">{item.model}</span>}
        <time className="ml-auto shrink-0 tabular-nums" dateTime={new Date(item.at).toISOString()}>
          {new Date(item.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
        </time>
      </div>
      {!reading && !read && item.title && <h3 className="mt-1 font-medium text-fg">{item.title}</h3>}
      {reading ? null : read ? (
        <details className="mt-1 text-meta">
          <summary className="cursor-pointer text-fg-muted">{tr('aosk.alert.dismiss')}</summary>
          <p className="whitespace-pre-wrap [overflow-wrap:anywhere]">{item.text}</p>
        </details>
      ) : <p className="my-1.5 whitespace-pre-wrap [overflow-wrap:anywhere] text-fg">{item.text}</p>}
      {!reading && !read && item.recommendation && <p className="my-1 [overflow-wrap:anywhere] text-meta text-fg-secondary">{item.recommendation}</p>}
      {!!item.evidenceIds.length && sessionId && <details className="mt-1 text-meta">
        <summary className="press cursor-pointer rounded-md px-2 py-1 font-medium text-fg hover:bg-hover">
          {tr('aosk.message.evidence')}
        </summary>
        {item.evidenceIds.slice(0, 12).map((id, i) => <Button key={id} variant="ghost" className={action}
          onClick={() => navigateToItem(sessionId, id)}>{tr('aosk.alert.evidence', { n: i + 1 })}</Button>)}
      </details>}
      {reply && mayReply && <form className="mt-2 space-y-1" onSubmit={event => void submit(event)}>
        <textarea className="w-full resize-y rounded-md border border-line-subtle bg-app p-2" aria-label={tr('aosk.message.reply')}
          value={text} maxLength={2000} onChange={event => setText(event.target.value)} />
        <Button type="submit" variant="primary" className={action} disabled={busy || !text.trim()}>{tr('aosk.message.sendReply')}</Button>
      </form>}
      {error && <p role="status" className="mt-1 whitespace-pre-wrap text-meta text-danger">{error}</p>}
      {submitted && <p role="status" className="mt-1 text-meta text-fg-muted">{tr('aosk.correction.submitted')}</p>}
    </article>
  )
}
