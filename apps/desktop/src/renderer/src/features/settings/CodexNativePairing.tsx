import { useEffect, useState } from 'react'
import { Smartphone } from 'lucide-react'
import type { CodexNativeRemoteResult } from '@pixelsky/protocol'
import { bridge, useEngineState } from '@/features/engine'
import { useI18n } from '@/i18n/I18nProvider'
import { tr } from '@/i18n/core'
import { Button, Switch } from '@/ui'

export function CodexNativePairing() {
  useI18n()
  const sharedHost = useEngineState(s => s.config?.codex?.codexSharedHost)
  const [result, setResult] = useState<CodexNativeRemoteResult | { status: 'expired' } | null>(null)
  const [pending, setPending] = useState(false)
  const expires = result?.status === 'code' ? result.expiresAt : undefined
  useEffect(() => {
    if (expires === undefined) return
    const timer = setTimeout(() => setResult({ status: 'expired' }), Math.max(0, expires - Date.now()))
    return () => clearTimeout(timer)
  }, [expires])

  const request = async (action: 'start' | 'pair') => {
    if (pending || !bridge) return
    setResult(null)
    setPending(true)
    try {
      setResult(await bridge.codexNativeRemote(action))
    } catch {
      setResult({ status: 'failed' })
    } finally {
      setPending(false)
    }
  }

  return (
    <section className="rounded-xl bg-surface px-4 py-3.5 shadow-sm" data-codex-native-pairing>
      <div className="flex items-center gap-2">
        <Smartphone size={16} aria-hidden="true" className="shrink-0 text-accent-fg" />
        <h4 className="text-ui font-semibold text-fg">{tr('subagentRoute.pairing.title')}</h4>
      </div>
      <p className="mt-1 text-label text-fg-secondary">{tr('subagentRoute.pairing.instructions')}</p>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <Button variant="ghost" disabled={!bridge || pending} onClick={() => void request('start')}>
          {tr('subagentRoute.pairing.start')}
        </Button>
        <Button variant="ghost" disabled={!bridge || pending} onClick={() => void request('pair')}>
          {tr('subagentRoute.pairing.generate')}
        </Button>
      </div>
      {pending && <p role="status" className="mt-2 text-meta text-fg-muted">{tr('subagentRoute.pairing.pending')}</p>}
      {result?.status === 'code' ? (
        <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 rounded-md bg-subtle p-2" data-native-pair-code>
          <code className="select-text break-all text-ui tracking-wide text-fg">{result.code}</code>
          <span className="text-meta text-fg-muted">
            {tr('subagentRoute.pairing.expires', { time: new Date(result.expiresAt).toLocaleTimeString() })}
          </span>
          <Button variant="ghost" onClick={() => setResult(null)}>{tr('subagentRoute.pairing.hide')}</Button>
        </div>
      ) : result && <p role="status" className="mt-2 text-meta text-fg-secondary">{tr(`subagentRoute.pairing.${result.status}`)}</p>}
      <div className="mt-3 flex items-start justify-between gap-3 border-t border-line-subtle pt-3">
        <div className="min-w-0">
          <div className="text-meta font-medium">{tr('settings.engines.EngineDetail.sharedHost')}</div>
          <p className="mt-0.5 text-label text-fg-muted">{tr('subagentRoute.pairing.sharedHint')}</p>
        </div>
        <Switch
          label={tr('settings.engines.EngineDetail.sharedHost')}
          checked={sharedHost === true}
          disabled={!bridge || sharedHost === undefined}
          onChange={on => void bridge?.setConfig('codex', { codexSharedHost: on }).catch(() => setResult({ status: 'failed' }))}
        />
      </div>
    </section>
  )
}
