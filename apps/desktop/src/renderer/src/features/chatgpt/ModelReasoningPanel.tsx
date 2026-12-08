import { useEffect, useRef, useState } from 'react'
import { Select } from '@/ui/Select'
import { SvgBlock } from '@/ui/markdown/SvgBlock'
import { svgDrawingPrompts } from './svgDrawingPrompts'
import { cutoffItem, gradeKnowledge, gradeReleases, knowledgeBank, knowledgePrompt, releaseItems, releasePrompt, releaseSelection, type KnowledgeVerdict } from './modelKnowledgeBank'
import { svgDrawingSource } from './svgDrawingTest'
import { NativeChatMarkdown } from './NativeChatMarkdown'
import { MAX_PNG_BASE64 } from '../../../../shared/types/response-images'
import { useI18n } from '@/i18n/I18nProvider'
import { runBenchmarkJobs } from './benchmarkRunner'
import { NATIVE_CHAT_DEADLINE_ERROR, NATIVE_CHAT_TIMEOUT_MS, NATIVE_CHAT_VISUAL_TIMEOUT_MS } from '../../../../shared/types/native-chat'
import { MAX_BENCHMARK_CONCURRENCY, type NativeChatEffort, type NativeChatMode, type NativeChatSpeed, type NativeChatUsage } from '../../../../shared/types/native-chat'
import {
  BANK_VERSION,
  candyReasoningItem,
  gradeReasoning,
  reasoningBank,
  reasoningCategories,
  reasoningPrompt,
  type ReasoningVerdict,
} from './modelReasoningBank'

type Result = { id: string; verdict: ReasoningVerdict | KnowledgeVerdict | 'failed' | 'preview'; ms: number; reply: string }
type Run = {
  id: string
  version: string
  model: string
  mode: NativeChatMode
  visual?: boolean
  knowledge?: boolean
  elapsedMs?: number
  effort?: NativeChatEffort
  speed?: NativeChatSpeed
  servedSpeeds?: NativeChatSpeed[]
  speedReports?: number
  concurrency?: number
  attempted?: number
  usageCount?: number
  usage?: NativeChatUsage
  error?: string
  startedAt: number
  planned: number
  results: Result[]
}
const key = (account: string) => 'pixelsky.model-reasoning.' + account
const questions = [...reasoningBank, candyReasoningItem]
const quick = reasoningBank.filter(item => item.id.endsWith('-1'))
const visual = {
  id: 'visual-preview',
  label: 'nativeChat.reasoningVisual',
  prompt:
    '画一幅简洁的环形星际空间站示意图：中央恒星、两个同心环、三处标记。请返回一个完整独立 SVG（可用 svg 代码块）；若通道支持直接返回 PNG，也可返回 PNG 图。不要用远程链接或 HTML 页面。',
} as const
const visualJobs = [visual, ...svgDrawingPrompts] as const
const findVisualJob = (id: string | undefined) => visualJobs.find(job => job.id === id)
function readHistory(account: string): Run[] {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(key(account)) ?? '[]')
    return Array.isArray(saved)
      ? saved.filter(run => run?.version === BANK_VERSION && Array.isArray(run.results)).slice(0, 12)
      : []
  } catch {
    return []
  }
}

export function ModelReasoningPanel({
  account,
  mode,
  model,
  effort,
  speed,
  onRunning,
}: {
  account: string
  mode: NativeChatMode
  model: string
  effort?: NativeChatEffort
  speed?: NativeChatSpeed
  onRunning: (busy: boolean) => void
}) {
  const { t } = useI18n()
  const bridge = window.pixelsky?.app
  const [pick, setPick] = useState('quick')
  const [concurrency, setConcurrency] = useState<'1' | '2' | '4'>('1')
  const [releaseIds, setReleaseIds] = useState<string[]>([])
  const [history, setHistory] = useState(() => readHistory(account))
  const [selected, setSelected] = useState<Run>()
  const [readingHistory, setReadingHistory] = useState(false)
  const [busy, setBusy] = useState(false)
  const [stopping, setStopping] = useState(false)
  const [notice, setNotice] = useState('')
  const operation = useRef<{ stop: boolean; requests: Set<string> } | null>(null)
  const panelMounted = useRef(true)
  useEffect(() => {
    panelMounted.current = true
    return () => {
      panelMounted.current = false
      const op = operation.current
      if (op) {
        op.stop = true
        for (const id of op.requests) if (bridge) void bridge.chatStop(id).catch(() => {})
      }
    }
  }, [bridge])

  const entries =
    pick === 'quick' ? quick : pick === 'all' ? reasoningBank : questions.filter(item => item.id === pick)
  const visualJob = findVisualJob(pick)
  const isRelease = pick === 'knowledge-release'
  const isCutoff = pick === cutoffItem.id
  const chosenReleases = isRelease ? releaseSelection(releaseIds) : []
  const count = visualJob || isCutoff || chosenReleases.length ? 1 : entries.length
  async function start() {
    if (!bridge || !model || operation.current || !count) return
    const op = { stop: false, requests: new Set<string>() }
    const started = performance.now()
    let failed = false
    operation.current = op
    const run: Run = {
      id: crypto.randomUUID(),
      version: BANK_VERSION,
      model,
      mode,
      visual: !!visualJob,
      knowledge: isRelease || isCutoff,
      startedAt: Date.now(),
      effort,
      speed,
      concurrency: Math.min(Number(concurrency), count, MAX_BENCHMARK_CONCURRENCY),
      attempted: 0,
      usageCount: 0,
      planned: isRelease ? chosenReleases.length : count,
      results: [],
    }
    setBusy(true)
    setNotice('')
    onRunning(true)
    setSelected(run)
    try {
      const jobs: { id: string; prompt: string; grade?: (reply: string) => Result['verdict'] }[] = visualJob
        ? [{
            ...visualJob,
            grade: (reply: string): Result['verdict'] =>
              visualJob.id !== visual.id && !svgDrawingSource(reply) ? 'format' : 'preview',
          }]
        : isRelease
          ? [{ id: 'knowledge-release', prompt: releasePrompt(chosenReleases) }]
          : isCutoff
            ? [{ id: cutoffItem.id, prompt: knowledgePrompt(cutoffItem), grade: (reply: string) => gradeKnowledge(cutoffItem, reply) }]
        : entries.map(item => ({
            id: item.id,
            prompt: reasoningPrompt(item),
            grade: (reply: string) => gradeReasoning(item, reply),
          }))
      const slots: Result[][] = []
      await runBenchmarkJobs(jobs, run.concurrency!, () => !op.stop && !failed, async (item, index) => {
        const id = crypto.randomUUID()
        op.requests.add(id)
        run.attempted = (run.attempted ?? 0) + 1
        const startAt = performance.now()
        let results: Result[]
        try {
          // Send only this item's prompt: no chat history, external tools, or answer key.
          const { text: reply, usage, speed: servedSpeed } = await bridge.chatSend({
            id,
            account,
            model,
            mode,
            effort,
            speed,
            benchmark: visualJob ? { runId: run.id, kind: 'visual' } : { runId: run.id },
            turns: [{ role: 'user', content: item.prompt }],
          })
          const ms = performance.now() - startAt
          if (servedSpeed) {
            run.speedReports = (run.speedReports ?? 0) + 1
            run.servedSpeeds = [...new Set([...(run.servedSpeeds ?? []), servedSpeed])]
          }
          if (usage) {
            run.usageCount = (run.usageCount ?? 0) + 1
            run.usage = {
              input: (run.usage?.input ?? 0) + usage.input,
              output: (run.usage?.output ?? 0) + usage.output,
              total: (run.usage?.total ?? 0) + usage.total,
            }
          }
          results = item.grade
            ? [{
                id: item.id,
                verdict: item.grade(reply),
                ms,
                reply: reply.slice(0, pick === visual.id ? MAX_PNG_BASE64 + 4_000 : visualJob ? 132_000 : 128_000),
              }]
            : gradeReleases(chosenReleases, reply.slice(0, 128_000)).map(result => ({ ...result, ms }))
        } catch (error) {
          if (op.stop) return
          failed = true
          const message = error instanceof Error ? error.message : String(error)
          run.error ??= message.includes(NATIVE_CHAT_DEADLINE_ERROR)
            ? t('nativeChat.reasoningDeadline', { p0: (visualJob ? NATIVE_CHAT_VISUAL_TIMEOUT_MS : NATIVE_CHAT_TIMEOUT_MS) / 60_000 })
            : message
          results = [{ id: item.id, verdict: 'failed', ms: performance.now() - startAt, reply: '' }]
        } finally {
          op.requests.delete(id)
        }
        if (op.stop) return
        slots[index] = results
        run.results = slots.flat()
        run.elapsedMs = performance.now() - started
        if (panelMounted.current) setSelected({ ...run })
      })
      run.elapsedMs = performance.now() - started
      if (panelMounted.current) setSelected({ ...run })
      if (run.attempted && panelMounted.current) {
        const next = [run, ...readHistory(account)].slice(0, 12)
        setHistory(next)
        try {
          localStorage.setItem(
            key(account),
            JSON.stringify(
              next.map(saved => ({
                ...saved,
                results: saved.results.map(result =>
                  result.reply.length > 180_000 ? { ...result, reply: '' } : result,
                ),
              })),
            ),
          )
        } catch {
          setNotice(t('nativeChat.reasoningSaveFailed'))
        }
      }
    } finally {
      operation.current = null
      onRunning(false)
      if (panelMounted.current) {
        setBusy(false)
        setStopping(false)
      }
    }
  }
  function stop() {
    const op = operation.current
    if (!op) return
    op.stop = true
    setStopping(true)
    for (const id of op.requests) if (bridge) void bridge.chatStop(id).catch(() => {})
  }

  const done = selected?.results.filter(r => r.verdict !== 'failed' && r.verdict !== 'preview') ?? []
  const visualResult = selected?.visual ? selected.results[0] : undefined
  const svgResult = !!visualResult && visualResult.id !== visual.id
  const svgSource = svgResult && visualResult?.verdict === 'preview' ? svgDrawingSource(visualResult.reply) : null
  const correct = done.filter(r => r.verdict === 'correct').length
  return (
    <div className="min-h-0 flex-1 overflow-y-auto">
      <section aria-label={t('nativeChat.reasoning')} className="mx-auto grid max-w-[52rem] gap-4 px-4 py-6 sm:px-6">
        <p className="text-sm text-fg-muted">{t('nativeChat.reasoningNote')}</p>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={busy}
            aria-pressed={!readingHistory}
            onClick={() => setReadingHistory(false)}
            className="rounded-md border border-line px-3 py-1.5"
          >
            {t('nativeChat.reasoningNew')}
          </button>
          <button
            type="button"
            disabled={busy}
            aria-pressed={readingHistory}
            onClick={() => setReadingHistory(true)}
            className="rounded-md border border-line px-3 py-1.5"
          >
            {t('nativeChat.reasoningHistory')}
          </button>
        </div>
        {readingHistory ? (
          <div className="grid gap-1.5">
            {!history.length && <p className="text-fg-muted">{t('nativeChat.reasoningEmpty')}</p>}
            {history.map(run => (
              <button
                key={run.id}
                type="button"
                aria-pressed={selected?.id === run.id}
                onClick={() => setSelected(run)}
                className="rounded-md bg-subtle px-3 py-2 text-left"
              >
                {run.model} ·{' '}
                {run.visual
                  ? t(findVisualJob(run.results[0]?.id)?.label ?? visual.label)
                  : run.knowledge ? t('nativeChat.reasoningKnowledge')
                  : run.results.filter(r => r.verdict === 'correct').length + '/' + run.planned}{' '}
                · {run.version} · {new Date(run.startedAt).toLocaleString()}
              </button>
            ))}
          </div>
        ) : (
          <div className="grid gap-3 rounded-xl border border-line-card p-3 sm:p-4">
            <div className="grid gap-1.5">
              <span>{t('nativeChat.reasoningPick')}</span>
              <Select
                label={t('nativeChat.reasoningPick')}
                value={pick}
                disabled={busy}
                onChange={setPick}
                className="h-9 w-full"
                options={[
                  { value: 'quick', label: t('nativeChat.reasoningQuick') },
                  ...visualJobs.map(job => ({ value: job.id, label: t(job.label) })),
                  { value: 'all', label: t('nativeChat.reasoningAll') },
                  { value: cutoffItem.id, label: cutoffItem.name, hint: t('nativeChat.reasoningKnowledge') },
                  { value: 'knowledge-release', label: t('nativeChat.reasoningKnowledgeRelease'), hint: t('nativeChat.reasoningKnowledge') },
                  ...questions.map(item => ({
                    value: item.id,
                    label: item.name,
                    hint: reasoningCategories[item.category],
                  })),
                ]}
              />
            </div>
            {visualJob && (
              <details className="text-sm text-fg-muted">
                <summary className="cursor-pointer">{t('nativeChat.reasoningVisualPrompt')}</summary>
                <p className="mt-2 max-h-64 overflow-auto whitespace-pre-wrap">{visualJob.prompt}</p>
              </details>
            )}
            {(isCutoff || isRelease) && (
              <p className="text-sm text-fg-muted">{t('nativeChat.reasoningKnowledgeNote')}</p>
            )}
            {isRelease && (
              <fieldset disabled={busy} className="grid gap-2">
                <legend className="mb-2 text-sm">{t('nativeChat.reasoningKnowledgeChoose', { n: releaseIds.length })}</legend>
                <div className="grid max-h-60 gap-1 overflow-y-auto sm:grid-cols-2">
                  {releaseItems.map(item => (
                    <label key={item.id} className="flex min-w-0 items-center gap-2 rounded-md bg-subtle px-3 py-2 text-sm">
                      <input
                        type="checkbox"
                        className="size-4 shrink-0 accent-accent"
                        checked={releaseIds.includes(item.id)}
                        onChange={e => {
                          const checked = e.target.checked
                          setReleaseIds(ids => checked ? [...ids, item.id] : ids.filter(id => id !== item.id))
                        }}
                      />
                      <span>{item.name}</span>
                    </label>
                  ))}
                </div>
              </fieldset>
            )}
            {entries.length === 1 && <p className="text-sm text-fg-muted">{entries[0]!.question}</p>}
            {count > 1 && <Select
              label={t('nativeChat.reasoningConcurrency')}
              value={concurrency}
              onChange={setConcurrency}
              disabled={busy}
              options={[
                { value: '1', label: t('nativeChat.reasoningSerial') },
                { value: '2', label: t('nativeChat.reasoningParallel', { n: 2 }) },
                { value: '4', label: t('nativeChat.reasoningParallel', { n: 4 }) },
              ]}
            />}
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-sm text-fg-muted">
                {model} · {t('nativeChat.reasoningCalls', { n: count })}
              </span>
              {busy ? (
                <button type="button" disabled={stopping} className="rounded-md bg-subtle px-3 py-1.5" onClick={stop}>
                  {t('nativeChat.stop')}
                </button>
              ) : (
                <button
                  type="button"
                  disabled={!bridge || !model || !count}
                  className="rounded-md bg-accent px-3 py-1.5 text-white disabled:opacity-40"
                  onClick={() => void start()}
                >
                  {t('nativeChat.reasoningRun')}
                </button>
              )}
            </div>
          </div>
        )}
        {notice && <p role="status">{notice}</p>}
        {selected && (
          <div className="grid gap-2">
            <div role="status" className="font-medium">
              {selected.model} ·{' '}
              {selected.visual
                ? visualResult && t(
                    visualResult.verdict === 'failed' ? 'nativeChat.reasoningVerdict.failed'
                      : !svgResult ? 'nativeChat.reasoningVerdict.preview'
                      : svgSource ? 'nativeChat.reasoningVerdict.svgValid' : 'nativeChat.reasoningVerdict.svgInvalid',
                  )
                : selected.results[0]?.id === cutoffItem.id ? cutoffItem.name
                : selected.knowledge
                  ? t('nativeChat.reasoningKnowledgeScore', {
                      correct,
                      total: done.filter(r => r.id !== cutoffItem.id).length,
                    })
                  : t('nativeChat.reasoningScore', { correct, answered: done.length, total: selected.planned })}
            </div>
            {selected.elapsedMs !== undefined && (
              <div className="flex flex-wrap gap-x-4 gap-y-1 text-sm text-fg-muted">
                <span>{t('nativeChat.reasoningElapsed', { seconds: (selected.elapsedMs / 1000).toFixed(1) })}</span>
                <span>{t('nativeChat.effort')}: {selected.effort?.toUpperCase() ?? t('nativeChat.effortDefault')}</span>
                {selected.speed && selected.speed !== 'default' && (
                  <span>{t('nativeChat.speedRequested', { tier: selected.speed })} · {t('nativeChat.speedServed', {
                    tier: selected.servedSpeeds?.join(' / ') ?? t('nativeChat.speedUnreported'),
                  })}{selected.speedReports && selected.speedReports !== selected.attempted ? ' (' + selected.speedReports + '/' + selected.attempted + ')' : ''}</span>
                )}
                <span>{selected.concurrency === 1 ? t('nativeChat.reasoningSerial') : t('nativeChat.reasoningParallel', { n: selected.concurrency ?? 1 })}</span>
                <span>{selected.usage
                  ? t('nativeChat.reasoningTokens', {
                      input: selected.usage.input, output: selected.usage.output, total: selected.usage.total,
                    })
                  : t('nativeChat.reasoningUsageMissing')}</span>
                {!!selected.usage && selected.usageCount !== selected.attempted &&
                  <span>{t('nativeChat.reasoningUsagePartial', { n: selected.usageCount ?? 0, total: selected.attempted ?? 0 })}</span>}
              </div>
            )}
            {selected.error && <p role="alert" className="text-sm text-danger">{selected.error}</p>}
            {busy && <progress className="w-full" max={selected.planned} value={selected.visual ? selected.results.length : done.length} />}
            {svgResult
              ? svgSource ? <SvgBlock code={svgSource} />
                : visualResult?.reply && <pre className="max-h-64 overflow-auto whitespace-pre-wrap break-words">{visualResult.reply}</pre>
              : visualResult?.reply && <NativeChatMarkdown text={visualResult.reply} />}
            {visualResult?.verdict === 'preview' && !visualResult.reply && (
              <p>{t('nativeChat.reasoningImageNotSaved')}</p>
            )}
            {selected.knowledge && selected.results.map(result => {
              const item = knowledgeBank.find(question => question.id === result.id)
              if (!item)
                return <p key={result.id}>{t('nativeChat.reasoningVerdict.failed')}</p>
              return (
                <div key={result.id} className="grid gap-1 rounded-lg border border-line-card p-3 text-sm">
                  <h3 className="font-medium">{item.name} · {t(`nativeChat.reasoningVerdict.${result.verdict}`)}</h3>
                  {result.reply && <p className="whitespace-pre-wrap break-words">{result.reply}</p>}
                  {item.date && <p className="text-fg-muted">{t('nativeChat.reasoningExpected')} <code>{item.date}</code></p>}
                  {item.source && <p className="break-all text-fg-muted">{item.source}</p>}
                </div>
              )
            })}
            {Object.entries(reasoningCategories).map(([category, label]) => {
              const results = selected.results.filter(r => r.id.startsWith(category + '-'))
              if (!results.length) return null
              const scored = results.filter(r => r.verdict !== 'failed')
              return (
                <div key={category} className="grid gap-1 rounded-lg border border-line-card px-3 py-2">
                  <h3 className="font-medium">
                    {label} · {scored.filter(r => r.verdict === 'correct').length}/{scored.length}
                  </h3>
                  {results.map(r => {
                    const item = questions.find(item => item.id === r.id)
                    return (
                      <details key={r.id} className="min-w-0 text-sm text-fg-muted">
                        <summary className="cursor-pointer">
                          {item?.name ?? r.id} · {t(`nativeChat.reasoningVerdict.${r.verdict}`)} ·{' '}
                          {(r.ms / 1000).toFixed(1)} s
                        </summary>
                        {item && r.verdict !== 'failed' && (
                          <p className="mt-1 break-words">
                            {t('nativeChat.reasoningExpected')} <code>{JSON.stringify(item.answer)}</code>
                          </p>
                        )}
                        {item?.explanation && r.verdict !== 'failed' && <p className="mt-1">{item.explanation}</p>}
                        {r.reply && <NativeChatMarkdown text={r.reply} />}
                      </details>
                    )
                  })}
                </div>
              )
            })}
          </div>
        )}
      </section>
    </div>
  )
}
