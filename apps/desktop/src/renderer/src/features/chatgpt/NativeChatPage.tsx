import { useEffect, useRef, useState, type FormEvent } from 'react'
import { ArrowUp, Square, Plus, LogOut, X } from 'lucide-react'
import { Select } from '@/ui/Select'
import { CodexPromptHandoff } from './CodexPromptHandoff'
import { CopyButton } from '@/ui/CopyButton'
import { StreamingContext } from '@/ui/markdown/MermaidBlock'
import { ModelReasoningPanel } from './ModelReasoningPanel'
import { NativeChatMarkdown } from './NativeChatMarkdown'
import { useI18n } from '@/i18n/I18nProvider'
import { nativeChatEfforts, nativeChatModels, nativeChatSpeeds, type NativeChatConnection, type NativeChatEffort, type NativeChatMode, type NativeChatReadFiles, type NativeChatSpeed, type NativeChatTool, type NativeChatTurn } from '../../../../shared/types/native-chat'

import { loadChatHistory, saveChatHistory } from './chatHistory'

export function NativeChatPage({ active }: { active: boolean }) {
  const { t } = useI18n()
  const [benchOpen, setBenchOpen] = useState(false)
  const [benchRunning, setBenchRunning] = useState(false)
  const [mode, setMode] = useState<NativeChatMode>('codex')
  const [connection, setConnection] = useState<NativeChatConnection>(null)
  const [accountBusy, setAccountBusy] = useState(false)
  const [turns, setTurns] = useState<NativeChatTurn[]>([])
  const [draft, setDraft] = useState('')
  const [result, setResult] = useState('')
  const [model, setModel] = useState('')
  const [effortsByModel, setEffortsByModel] = useState<Record<string, NativeChatEffort | ''>>({})
  const [speedByModel, setSpeedByModel] = useState<Record<string, NativeChatSpeed>>({})
  const [lastSpeed, setLastSpeed] = useState<{ requested: NativeChatSpeed; served?: NativeChatSpeed }>()
  const [tool, setTool] = useState<NativeChatTool>()
  const [readFiles, setReadFiles] = useState<NativeChatReadFiles>()
  const [pickingFiles, setPickingFiles] = useState(false)
  const [draggingFiles, setDraggingFiles] = useState(false)
  const filePickActive = useRef(false)
  const [sending, setSending] = useState(false)
  const [historyReady, setHistoryReady] = useState(false)
  const [error, setError] = useState('')
  const drafts = useRef({ codex: '', chat: '' })
  const current = useRef<string | null>(null)
  const identity = useRef('')
  const scroll = useRef<HTMLDivElement>(null)
  const follow = useRef(true)
  const cancelled = useRef(false)
  const loaded = useRef(false)
  const bridge = window.pixelsky?.app
  const choices = nativeChatModels(connection?.models ?? [], mode)
  const selectedModel = choices.find(item => item.id === model)
  const supportedEfforts = nativeChatEfforts(mode, selectedModel)
  const speeds = nativeChatSpeeds(selectedModel)
  const speedKey = (connection?.account ?? '') + ':' + model
  const savedSpeed = speedByModel[speedKey] ?? 'default'
  const speed = speeds.includes(savedSpeed) ? savedSpeed : 'default'
  const savedEffort = effortsByModel[model]
  const effort = savedEffort && supportedEfforts.includes(savedEffort) ? savedEffort : undefined

  function apply(next: NativeChatConnection) {
    const key = next?.account ?? ''
    if (key !== identity.current) {
      identity.current = key
      setLastSpeed(undefined)
      setTool(undefined)
      setReadFiles(undefined)
      drafts.current = { codex: '', chat: '' }
      setHistoryReady(false)
      setTurns([])
      setDraft('')
      setResult('')
    }
    setConnection(next)
    const available = nativeChatModels(next?.models ?? [], mode)
    setModel(prev => available.some(m => m.id === prev) ? prev : (available[0]?.id ?? ''))
  }

  function changeMode(next: NativeChatMode) {
    if (next === mode || accountBusy || pickingFiles || current.current || benchRunning) return
    drafts.current[mode] = draft
    setMode(next)
    setLastSpeed(undefined)
    setTool(undefined)
    setReadFiles(undefined)
    setDraft(drafts.current[next])
    setHistoryReady(false)
    setTurns([])
    setModel(nativeChatModels(connection?.models ?? [], next)[0]?.id ?? '')
    setError('')
    follow.current = true
  }

  function changeAccount(action: 'connect' | 'disconnect') {
    if (!bridge || sending || accountBusy || pickingFiles || benchRunning) return
    setError('')
    setAccountBusy(true)
    void bridge.chatAccount(action).then(apply).catch(e => setError(String(e.message ?? e)))
      .finally(() => setAccountBusy(false))
  }

  useEffect(() => {
    if (!active || !bridge || loaded.current) return
    loaded.current = true
    setAccountBusy(true)
    void bridge.chatState().then(apply).catch(e => setError(String(e.message ?? e)))
      .finally(() => setAccountBusy(false))
  }, [active, bridge])

  useEffect(() => bridge?.onChatDelta((id, delta) => {
    if (current.current !== id) return
    else setResult(text => text + delta)
  }), [bridge])

  const account = connection?.account
  useEffect(() => {
    if (!account) return
    let cancelled = false
    void loadChatHistory(account + '.' + mode).then(history => {
      if (cancelled) return
      setTurns(history)
      setHistoryReady(true)
    })
    return () => { cancelled = true }
  }, [account, mode])

  useEffect(() => {
    if (active && follow.current && scroll.current) scroll.current.scrollTop = scroll.current.scrollHeight
  }, [active, result, turns])

  async function chooseTool(next: 'none' | 'source' | NativeChatTool) {
    if (next !== 'source') {
      setTool(next === 'none' ? undefined : next)
      setReadFiles(undefined)
      return
    }
    await attachFiles()
  }

  async function attachFiles(dropped?: File[]) {
    if (!bridge || !connection || accountBusy || current.current || filePickActive.current) return
    filePickActive.current = true
    setPickingFiles(true)
    setError('')
    try {
      const files = await bridge.chatPickFiles(dropped)
      if (files) {
        setReadFiles(files)
        setTool(undefined)
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      filePickActive.current = false
      setPickingFiles(false)
    }
  }

  async function save(next: NativeChatTurn[], account: string) {
    setTurns(next)
    try { await saveChatHistory(account + '.' + mode, next) }
    catch { setError(t('nativeChat.saveFailed')) }
  }

  async function send(event?: FormEvent) {
    event?.preventDefault()
    const text = draft.trim()
    if (!bridge || !connection || !historyReady || accountBusy || filePickActive.current || current.current || benchRunning || !model || !text) return
    const id = crypto.randomUUID()
    const account = connection.account
    const submitted: NativeChatTurn[] = [...turns, { role: 'user', content: text }]
    current.current = id
    cancelled.current = false
    follow.current = true
    setError('')
    setLastSpeed(undefined)
    setDraft('')
    setResult('')
    setSending(true)
    setTurns(submitted)
    try {
      const reply = await bridge.chatSend({ id, account, model, mode, effort, speed, tool, readOnlyFilesId: readFiles?.id, turns: submitted })
      setLastSpeed({ requested: speed, served: reply.speed })
      setReadFiles(undefined)
      setTool(undefined)
      await save([...submitted, { role: 'assistant', content: reply.text }], account)
    } catch (cause) {
      setTurns(turns)
      setDraft(text)
      if (!cancelled.current) setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      current.current = null
      setSending(false)
      setResult('')
    }
  }

  const stop = () => {
    if (!current.current || !bridge) return
    cancelled.current = true
    void bridge.chatStop(current.current).catch(e => setError(String(e.message ?? e)))
  }

  const modelToolbar = connection && (
    <div className="flex shrink-0 flex-wrap items-center justify-end gap-x-3 gap-y-2">
      <Select
        label={t('nativeChat.model')}
        value={model}
        placeholder={t('nativeChat.noModels')}
        className="w-48"
        disabled={sending || accountBusy || benchRunning || !choices.length}
        options={choices.map(m => ({ value: m.id, label: m.name }))}
        onChange={value => { setModel(value); setLastSpeed(undefined) }}
      />
      <Select<NativeChatEffort | ''>
        label={t('nativeChat.effort')}
        value={effort ?? ''}
        disabled={sending || accountBusy || benchRunning || !supportedEfforts.length}
        className="w-36"
        options={[
          { value: '', label: t(supportedEfforts.length ? 'nativeChat.effortDefault' : 'nativeChat.effortUnavailable') },
          ...supportedEfforts.map(value => ({ value, label: value.toUpperCase() })),
        ]}
        onChange={value => setEffortsByModel(prev => ({ ...prev, [model]: value }))}
      />
      <Select<NativeChatSpeed>
        label={t('nativeChat.speed')}
        value={speed}
        disabled={sending || accountBusy || benchRunning || speeds.length < 2}
        className="w-36"
        options={speeds.map(value => ({ value, label: t('nativeChat.speed.' + value as 'nativeChat.speed.default' | 'nativeChat.speed.fast' | 'nativeChat.speed.ultrafast') }))}
        onChange={value => setSpeedByModel(prev => ({ ...prev, [speedKey]: value }))}
      />
      <div className="flex w-full flex-wrap justify-end gap-x-3 text-xs text-fg-muted">
        <span>{t('nativeChat.subscription', { plan: connection.plan ?? t('nativeChat.subscriptionUnknown') })}</span>
        {speeds.length < 2 && <span>{t('nativeChat.speedUnavailable')}</span>}
        {speed !== 'default' && <span>{t('nativeChat.speedQuota')}</span>}
        {!benchOpen && lastSpeed && (lastSpeed.served || lastSpeed.requested !== 'default') && (
          <span>{t('nativeChat.speedServed', { tier: lastSpeed.served ?? t('nativeChat.speedUnreported') })}</span>
        )}
      </div>
    </div>
  )

  return (
    <section hidden={!active} className={active ? 'absolute inset-0 flex min-w-0 flex-col bg-app' : undefined} aria-label={t('nativeChat.title')}>
      <header className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-2 border-b border-line-card px-4 py-3 sm:px-6">
        <h2 className="mr-auto whitespace-nowrap text-sm font-semibold">{t('nativeChat.title')}</h2>
        <div role="group" aria-label={t('nativeChat.mode')} className="flex rounded-lg bg-sidebar p-0.5">
          {(['codex', 'chat'] as const).map(item => <button key={item} type="button" aria-pressed={mode === item}
            className={mode === item ? 'rounded-md bg-app px-3 py-1 font-medium' : 'rounded-md px-3 py-1 text-fg-muted'}
            disabled={sending || accountBusy || pickingFiles || benchRunning} onClick={() => changeMode(item)}>{t(item === 'codex' ? 'nativeChat.codexMode' : 'nativeChat.chatMode')}</button>)}
        </div>
        {connection ? <>
          <button className="rounded-md px-2 py-1.5 hover:bg-sidebar" type="button" aria-pressed={benchOpen}
            disabled={sending || accountBusy || pickingFiles || benchRunning} onClick={() => setBenchOpen(open => !open)}>
            {t('nativeChat.reasoning')}
          </button>
          <button className="rounded-md px-2 py-1.5 hover:bg-sidebar" type="button" disabled={sending || accountBusy || pickingFiles || benchOpen}
            onClick={() => { save([], connection.account); setDraft(''); setError(''); setReadFiles(undefined); setTool(undefined) }}>
            <Plus className="mr-1 inline" size={15} />{t('nativeChat.new')}
          </button>
          <button className="rounded-md px-2 py-1.5 hover:bg-sidebar" type="button" disabled={sending || accountBusy || pickingFiles || benchRunning}
            onClick={() => changeAccount('disconnect')}>
            <LogOut className="mr-1 inline" size={15} />{t('nativeChat.disconnect')}
          </button>
        </> : null}
      </header>
      <p className="mx-auto w-full max-w-[52rem] shrink-0 px-4 pt-3 text-xs text-fg-muted sm:px-6">{t(mode === 'chat' ? 'nativeChat.chatNote' : 'nativeChat.codexNote')}</p>
      {!connection ? (
        <div className="m-auto grid max-w-md justify-items-center gap-4 px-6 text-center">
          {error && <p role="alert" className="text-sm text-fg">{error}</p>}
          <p className="text-fg-muted">{t('nativeChat.description')}</p>
          <button type="button" className="rounded-lg bg-accent px-4 py-2 text-white" disabled={accountBusy}
            onClick={() => changeAccount('connect')}>{t(accountBusy ? 'nativeChat.connecting' : 'nativeChat.connect')}</button>
        </div>
      ) : benchOpen ? (
        <>
          <ModelReasoningPanel key={connection.account} account={connection.account} model={model} effort={effort} speed={speed} mode={mode} onRunning={setBenchRunning} />
          <div className="mx-auto w-full max-w-[52rem] shrink-0 px-4 pb-4 sm:px-6">{modelToolbar}</div>
        </>
      ) : <>
        <div ref={scroll} className="min-h-0 flex-1 overflow-y-auto [scrollbar-gutter:stable_both-edges]" onScroll={e => {
          const el = e.currentTarget
          follow.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80
        }}>
          <div className="mx-auto flex w-full max-w-[52rem] flex-col gap-6 px-4 py-6 sm:px-6">
            {turns.length === 0 && <p className="py-12 text-center text-fg-muted">{t('nativeChat.empty')}</p>}
            {turns.map((turn, i) => turn.role === 'user' ? (
              <div key={i} className="min-w-0 max-w-[min(90%,38rem)] self-end rounded-2xl rounded-br-md border border-line-subtle bg-subtle px-4 py-3">
                <NativeChatMarkdown text={turn.content} />
                <div className="mt-1 flex justify-end"><CopyButton text={turn.content} label={t('nativeChat.copyMessage')} iconOnly /></div>
              </div>
            ) : (
              <article key={i} className="min-w-0">
                <NativeChatMarkdown text={turn.content} />
                <div className="mt-1 flex justify-end"><CopyButton text={turn.content} label={t('nativeChat.copyMessage')} iconOnly /></div>
                <CodexPromptHandoff text={turn.content} />
              </article>
            ))}
            {sending && (result ? (
              <article className="min-w-0" aria-busy="true">
                <StreamingContext.Provider value={true}><NativeChatMarkdown text={result} /></StreamingContext.Provider>
                <div className="mt-1 flex justify-end"><CopyButton text={result} label={t('nativeChat.copyMessage')} iconOnly /></div>
              </article>
            ) : <p className="text-sm text-fg-muted" role="status">{t('nativeChat.waiting')}</p>)}
          </div>
        </div>
        <form className="mx-auto flex w-full max-w-[52rem] shrink-0 flex-col gap-2 px-4 pb-4 pt-2 sm:px-6" onSubmit={send}
          onDragOver={e => {
            if (!e.dataTransfer.types.includes('Files')) return
            e.preventDefault()
            const accepts = !sending && !accountBusy && !pickingFiles
            e.dataTransfer.dropEffect = accepts ? 'copy' : 'none'
            setDraggingFiles(accepts)
          }}
          onDragLeave={e => {
            if (!(e.relatedTarget instanceof Node) || !e.currentTarget.contains(e.relatedTarget)) setDraggingFiles(false)
          }}
          onDrop={e => {
            setDraggingFiles(false)
            if (!e.dataTransfer.types.includes('Files')) return
            e.preventDefault()
            const dropped = Array.from(e.dataTransfer.files)
            if (dropped.length) void attachFiles(dropped)
          }}>
          {error && <p role="alert" className="text-sm text-fg">{error}</p>}
          {mode === 'chat' && <p className="text-xs text-fg-muted">{t('nativeChat.imageUnavailable')}</p>}
          {!model && <p className="text-sm text-fg-muted">{t(mode === 'chat' ? 'nativeChat.chatUnavailable' : 'nativeChat.noModels')}</p>}
          {draggingFiles && <p role="status" className="px-1 text-xs text-fg">{t('nativeChat.dropFiles')}</p>}
          {readFiles && <div className="flex items-center gap-2 px-1 text-xs text-fg-muted">
            <p className="min-w-0 break-words">{t('nativeChat.readFiles', { names: readFiles.names.join(', ') })}</p>
            <button type="button" className="shrink-0 rounded-md p-1 hover:bg-sidebar" disabled={sending || pickingFiles}
              aria-label={t('nativeChat.removeFiles')} title={t('nativeChat.removeFiles')} onClick={() => setReadFiles(undefined)}>
              <X size={14} aria-hidden />
            </button>
          </div>}
          <div className={'flex items-end gap-2 rounded-2xl border bg-sidebar p-2 ' + (draggingFiles ? 'border-accent ring-1 ring-accent' : 'border-line-card focus-within:border-line-strong')}>
            <Select<'none' | 'source' | NativeChatTool>
              label={t('nativeChat.tools')}
              value={readFiles ? 'source' : tool ?? 'none'}
              disabled={sending || accountBusy || pickingFiles}
              className="w-32 self-end"
              icon={<Plus size={14} aria-hidden />}
              options={[
                { value: 'none', label: t('nativeChat.toolsNone') },
                { value: 'web_search', label: t('nativeChat.toolsWeb') },
                { value: 'source', label: t('nativeChat.toolsSource') },
              ]}
              onChange={next => void chooseTool(next)}
            />
            <textarea className="min-h-12 max-h-40 min-w-0 flex-1 resize-y bg-transparent px-2 py-1 text-prose text-fg outline-none" rows={2}
              aria-label={t('nativeChat.message')} placeholder={t('nativeChat.message')} value={draft}
              readOnly={sending || accountBusy || pickingFiles} maxLength={64000} onChange={e => setDraft(e.target.value)}
              onKeyDown={e => {
                if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing && e.keyCode !== 229) {
                  e.preventDefault()
                  void send()
                }
              }} />
            <button type={sending ? "button" : "submit"}
              className="press inline-flex size-9 shrink-0 items-center justify-center rounded-lg bg-primary text-primary-fg hover:opacity-90 disabled:opacity-40"
              onClick={sending ? stop : undefined}
              disabled={!sending && (!draft.trim() || !model || !historyReady || accountBusy || pickingFiles)}
              aria-label={t(sending ? 'nativeChat.stop' : 'nativeChat.send')}>
              {sending ? <Square key="stop" size={16} fill="currentColor" className="action-state" />
                : <ArrowUp key="send" size={18} className="action-state" />}
            </button>
          </div>
          {modelToolbar}
        </form>
      </>}
    </section>
  )
}
