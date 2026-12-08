import { ExternalLink, ShieldAlert } from 'lucide-react'
import { tr } from '@/i18n/core'
import { dotConfirmationUrl } from './conversation'

export function DotConfirmation({ dotId, rowId }: { dotId?: string; rowId: string }) {
  return (
    <div className="dot-note dot-confirmation" data-level="warn" role="group" aria-label={tr('dot.confirmationTitle')}>
      <ShieldAlert size={16} className="dot-note-icon" aria-hidden="true" />
      <div className="min-w-0 flex-1">
        <p className="font-semibold text-fg">{tr('dot.confirmationTitle')}</p>
        <p>{tr('dot.confirmationDetail')}</p>
      </div>
      <a className="dot-web-link" href={dotConfirmationUrl(dotId, rowId)} target="_blank" rel="noreferrer">
        {tr('dot.confirmationAction')}
        <ExternalLink size={12} aria-hidden="true" />
      </a>
    </div>
  )
}
