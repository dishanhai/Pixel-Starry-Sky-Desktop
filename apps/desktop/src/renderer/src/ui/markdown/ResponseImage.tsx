import { useContext, useMemo, useState } from 'react'
import { checkSvg } from '@pixelsky/protocol'
import { tr } from '@/i18n/core'
import { ZoomableImage } from '@/ui/ImageViewer'
import { defaultUrlTransform } from 'react-markdown'
import type { Root } from 'hast'
import { StreamingContext } from './MermaidBlock'
import {
  embeddedSvgSource,
  isResponseImageData,
  MAX_SVG_SOURCE,
  pngImage,
} from '../../../../shared/types/response-images'
import { prepareSvg } from './svg'

type MarkdownNode = {
  type: string
  value?: string
  lang?: string
  children?: MarkdownNode[]
  position?: Root['position']
}
const onlySvg = /^\s*<svg(?:\s[^<>]*?)?(?:\/>|>[\s\S]*<\/svg\s*>)\s*$/i

/** Transform only complete, standalone SVG HTML blocks; generic HTML stays ignored by ReactMarkdown. */
export function remarkResponseSvg() {
  return (tree: { children: MarkdownNode[] }) => {
    tree.children = tree.children.map(node => {
      const value =
        node.type === 'html'
          ? node.value
          : node.type === 'paragraph' &&
              node.children?.every(child => child.type === 'html' || (child.type === 'text' && !child.value?.trim()))
            ? node.children.map(child => (child.type === 'html' || child.type === 'text' ? child.value : '')).join('')
            : ''
      return value && value.length <= MAX_SVG_SOURCE && onlySvg.test(value) && !checkSvg(value)
        ? { type: 'code', lang: 'svg', value, position: node.position }
        : node
    })
  }
}

export function responseImageUrl(url: string, key: string, fallback = defaultUrlTransform) {
  return key === 'src' && isResponseImageData(url) ? url : fallback(url)
}

function safeSource(input: string, pngBlock: boolean): string | null {
  if (pngBlock || input.startsWith('data:image/png;')) return pngImage(input.trim())
  const svg = embeddedSvgSource(input)
  if (!svg || svg.length > MAX_SVG_SOURCE || !onlySvg.test(svg) || checkSvg(svg)) return null
  const prepared = prepareSvg(svg)
  return prepared ? 'data:image/svg+xml,' + encodeURIComponent(prepared) : null
}

export function ResponseImage({ input, alt, pngBlock = false }: { input: string; alt?: string; pngBlock?: boolean }) {
  const streaming = useContext(StreamingContext)
  const safe = useMemo(() => (streaming ? null : safeSource(input, pngBlock)), [streaming, input, pngBlock])
  const [failed, setFailed] = useState<string | null>(null)
  const name = alt || tr('markdown.image.name')
  if (streaming) return <span className="text-meta text-fg-muted">{tr('markdown.image.loading')}</span>
  if (!safe || failed === safe)
    return (
      <span data-response-image="unavailable" className="text-meta text-fg-muted">
        {tr('markdown.image.unavailable', { p0: name })}
      </span>
    )
  return (
    <ZoomableImage
      src={safe}
      alt={name}
      onError={() => setFailed(safe)}
      className="inline-block max-h-96 max-w-full rounded-md object-contain align-middle"
    />
  )
}
