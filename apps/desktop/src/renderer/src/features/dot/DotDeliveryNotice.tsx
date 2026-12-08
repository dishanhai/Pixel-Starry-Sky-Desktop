import { ExternalLink, TriangleAlert } from 'lucide-react'
import { tr } from '@/i18n/core'
import { Button, CopyButton } from '@/ui'

/** Uncertain delivery must be checked by the user, never automatically resent. */
export function DotDeliveryNotice({
  text,
  files,
  error,
  web,
  busy,
  onResolve,
}: {
  text: string
  files?: string[]
  error?: string
  web: string
  busy: boolean
  onResolve: () => void
}) {
  return (
    <div role="alert" className="dot-note mb-2 flex-wrap" data-level="warn">
      <div className="flex w-full flex-wrap items-center gap-1.5">
        <Button variant="primary" className="h-auto min-h-7 whitespace-normal px-2 py-1 text-meta" disabled={busy} onClick={onResolve}>
          {tr('dot.resolveDelivery')}
        </Button>
        <a href={web} target="_blank" rel="noreferrer" className="dot-web-link">
          {tr('dot.openWeb')}
          <ExternalLink size={12} />
        </a>
        {text && <CopyButton text={text} />}
      </div>
      <TriangleAlert size={14} className="dot-note-icon" aria-hidden />
      <div className="min-w-0 flex-1 space-y-1">
        <p className="font-medium text-fg">{tr('dot.uncertainDelivery')}</p>
        {error && <p className="text-fg-secondary">{error}</p>}
        {!!files?.length && <p className="break-words text-fg-muted">{files.join(' · ')}</p>}
        {text && <p className="max-h-24 overflow-auto whitespace-pre-wrap text-fg-muted">{text}</p>}
      </div>
    </div>
  )
}
