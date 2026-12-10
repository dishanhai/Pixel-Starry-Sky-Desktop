import { ArrowUp } from 'lucide-react'
import { useEffect, useImperativeHandle, useState, type Dispatch, type ReactNode, type Ref, type SetStateAction } from 'react'
import { DOT_TEXT_LIMIT } from '@pixelsky/protocol'
import { CARD_STYLE } from '@/features/session/composerStyles'
import { tr } from '@/i18n/core'
import { useI18n } from '@/i18n/I18nProvider'

export type DotDraftUpdate = Dispatch<SetStateAction<string>>

function readDraft(key: string): string {
  try {
    return localStorage.getItem(key) ?? ''
  } catch {
    return ''
  }
}

/** Keep transient input changes out of the conversation and its already loaded rows. */
export function DotComposer({
  draftKey,
  updateDraft,
  area,
  name,
  blocked,
  hasFiles,
  notices,
  children,
  add,
  voice,
  onPasteFiles,
  onSend,
}: {
  draftKey: string
  updateDraft: Ref<DotDraftUpdate>
  area: Ref<HTMLTextAreaElement>
  name: string
  blocked: boolean
  hasFiles: boolean
  notices: ReactNode
  children: ReactNode
  add: ReactNode
  voice: ReactNode
  onPasteFiles: (files: File[]) => void
  onSend: (text: string) => Promise<boolean>
}) {
  useI18n()
  const [text, setText] = useState(() => readDraft(draftKey))
  useImperativeHandle(updateDraft, () => setText, [setText])
  useEffect(() => {
    try {
      localStorage.setItem(draftKey, text)
    } catch {
      /* Editing remains available when storage is blocked. */
    }
  }, [draftKey, text])
  const tooLong = text.length > DOT_TEXT_LIMIT
  const disabled = blocked || tooLong || (!text.trim() && !hasFiles)
  const submit = async (): Promise<void> => {
    if (disabled) return
    if (await onSend(text)) setText(current => (current === text ? '' : current))
  }

  return (
    <form
      className="dot-composer-form"
      onSubmit={e => {
        e.preventDefault()
        void submit()
      }}
    >
      {notices}
      {tooLong && <p role="alert" className="dot-note mb-2" data-level="error">{tr('dot.textTooLong')}</p>}
      <div className={CARD_STYLE + ' dot-composer'}>
        {children}
        <div className="dot-composer-line">
          {add}
          <textarea
            ref={area}
            autoFocus
            onPaste={e => {
              const files = [...e.clipboardData.files]
              if (!files.length) return
              e.preventDefault()
              onPasteFiles(files)
            }}
            rows={1}
            aria-label={tr('dot.message')}
            placeholder={tr('dot.placeholderName', { name })}
            value={text}
            onChange={e => setText(e.target.value)}
            onKeyDown={e => {
              if (e.key !== 'Enter' || e.shiftKey || e.nativeEvent.isComposing || e.nativeEvent.keyCode === 229) return
              e.preventDefault()
              void submit()
            }}
          />
          {voice}
          <button
            type="submit"
            className="dot-send"
            aria-label={tr('dot.send')}
            title={tr('dot.send')}
            disabled={disabled}
          >
            <ArrowUp size={18} />
          </button>
        </div>
      </div>
    </form>
  )
}
