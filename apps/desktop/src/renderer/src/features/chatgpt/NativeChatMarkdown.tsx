import { createContext, memo, useContext } from 'react'
import ReactMarkdown, { type Components } from 'react-markdown'
import remarkBreaks from 'remark-breaks'
import remarkGfm from 'remark-gfm'
import type { Element, Root } from 'hast'
import { useI18n } from '@/i18n/I18nProvider'
import { isResponseImageData } from '../../../../shared/types/response-images'
import { ResponseImage, remarkResponseSvg, responseImageUrl } from '@/ui/markdown/ResponseImage'
import { SvgBlock } from '@/ui/markdown/SvgBlock'
import { CopyButton } from '@/ui/CopyButton'
import { MARKDOWN_PROSE, remarkCjkStrong } from '@/ui/markdown/Markdown'

const plugins = [remarkResponseSvg, remarkGfm, remarkCjkStrong, remarkBreaks]
const headingLevel = (node: Root['children'][number]) =>
  node.type === 'element' && /^h[1-6]$/.test(node.tagName) ? Number(node.tagName[1]) : 0

// Use parsed headings, not line patterns: fenced code and quotes do not divide the message.
export function sectionCopyBoundaries() {
  return (root: Root) => {
    const open: { node: Element; level: number }[] = []
    for (const node of root.children) {
      if (node.type !== 'element' || !node.position) continue
      const level = headingLevel(node)
      if (!level) continue
      while (open.length && open[open.length - 1]!.level >= level) {
        open.pop()!.node.properties.dataCopyEnd = node.position.start.offset
      }
      node.properties.dataCopyHeading = true
      open.push({ node, level })
    }
  }
}

// The copy actions do not activate links, fetch media or execute code.
const MessageSource = createContext('')
const source = (text: string, node?: Element, end = node?.position?.end.offset) =>
  node?.position ? text.slice(node.position.start.offset, end).trimEnd() : ''

const heading = (Tag: 'h1' | 'h2' | 'h3' | 'h4' | 'h5' | 'h6'): Components['h2'] =>
  function CopyHeading({ node, children }) {
    const { t } = useI18n()
    const text = useContext(MessageSource)
    const end = node?.properties.dataCopyEnd
    const topLevel = node?.properties.dataCopyHeading === true
    return (
      <Tag className="flex items-baseline gap-1 [&>span]:min-w-0">
        <span>{children}</span>
        {topLevel && (
          <CopyButton
            text={source(text, node, typeof end === 'number' ? end : text.length)}
            label={t('nativeChat.copySection')}
            iconOnly
          />
        )}
      </Tag>
    )
  }
const components: Components = {
  h1: heading('h1'),
  h2: heading('h2'),
  h3: heading('h3'),
  h4: heading('h4'),
  h5: heading('h5'),
  h6: heading('h6'),
  a: ({ children }) => <span className="underline decoration-line-strong underline-offset-2">{children}</span>,
  table: function CopyTable({ node, ...props }) {
    const { t } = useI18n()
    const text = useContext(MessageSource)
    return (
      <div className="my-3 max-w-full rounded-lg border border-line-card">
        <div className="flex justify-end border-b border-line-subtle px-2 py-0.5">
          <CopyButton text={source(text, node)} label={t('nativeChat.copyTable')} iconOnly />
        </div>
        <div className="overflow-x-auto">
          <table className="min-w-full [&_td]:min-w-24" {...props} />
        </div>
      </div>
    )
  },
  img: ({ src, alt }) =>
    typeof src === 'string' && isResponseImageData(src) ? (
      <ResponseImage input={src} alt={alt} />
    ) : (
      <span className="text-fg-muted">{alt}</span>
    ),
  pre: function CopyCode({ node, ...props }) {
    const { t } = useI18n()
    const code = node?.children[0]
    const value =
      code?.type === 'element' && code.children[0]?.type === 'text' ? code.children[0].value.replace(/\n$/, '') : ''
    const language = code?.type === 'element' ? code.properties.className : undefined
    if (Array.isArray(language) && language.includes('language-svg')) return <SvgBlock code={value} />
    if (Array.isArray(language) && language.includes('language-png')) return <ResponseImage input={value} pngBlock />
    return (
      <div className="my-3 rounded-lg border border-line-card bg-subtle">
        <div className="flex justify-end border-b border-line-subtle px-2 py-0.5">
          <CopyButton text={value} label={t('nativeChat.copyCode')} iconOnly />
        </div>
        <pre className="max-w-full overflow-x-auto p-3 font-mono text-sm" {...props} />
      </div>
    )
  },
}
export const NativeChatMarkdown = memo(function NativeChatMarkdown({ text }: { text: string }) {
  return (
    <MessageSource.Provider value={text}>
      <div className={MARKDOWN_PROSE + ' min-w-0 [overflow-wrap:anywhere] [&_pre]:[overflow-wrap:normal]'}>
        <ReactMarkdown
          remarkPlugins={plugins}
          rehypePlugins={[sectionCopyBoundaries]}
          components={components}
          skipHtml
          urlTransform={(url, key) => responseImageUrl(url, key)}
          disallowedElements={['input']}
        >
          {text}
        </ReactMarkdown>
      </div>
    </MessageSource.Provider>
  )
})
