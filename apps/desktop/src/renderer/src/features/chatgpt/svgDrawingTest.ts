import { checkSvg } from '@pixelsky/protocol'
import { prepareSvg, svgParseError } from '@/ui/markdown/svg'
import { MAX_SVG_SOURCE } from '../../../../shared/types/response-images'

/** Accept a single vector document, either raw or in a standalone SVG code fence. */
export function svgDrawingSource(reply: string): string | null {
  const text = reply.trim()
  if (text.length > MAX_SVG_SOURCE + 4_000) return null
  const fence = /^(\x60{3,}|~{3,})svg[ \t]*\r?\n([\s\S]*?)\r?\n\1[ \t]*$/i.exec(text)
  const source = (fence ? fence[2] : text).trim()
  if (
    source.length > MAX_SVG_SOURCE ||
    !/^<svg(?:\s[^<>]*?)?>[\s\S]*<\/svg\s*>$/.test(source) ||
    /<!DOCTYPE/i.test(source) ||
    checkSvg(source)
  ) return null
  const svg = prepareSvg(source)
  return svg && !svgParseError(svg) ? source : null
}
