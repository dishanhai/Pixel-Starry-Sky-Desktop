export const MAX_PNG_BASE64 = 8_000_000
export const MAX_SVG_SOURCE = 128_000
const PNG = 'data:image/png;base64,'
const SVG = 'data:image/svg+xml,'
const pngSig = '\x89PNG\r\n\x1a\n'

export function pngImage(data: string): string | null {
  const value = (data.startsWith(PNG) ? data.slice(PNG.length) : data).trim()
  if (
    value.length < 44 ||
    value.length > MAX_PNG_BASE64 ||
    value.length % 4 !== 0 ||
    !/^[A-Za-z0-9+/]+={0,2}$/.test(value)
  )
    return null
  const head = atob(value.slice(0, 32))
  if (!head.startsWith(pngSig) || head.slice(8, 16) !== '\0\0\0\rIHDR') return null
  const u32 = (i: number) =>
    head.charCodeAt(i) * 2 ** 24 +
    head.charCodeAt(i + 1) * 2 ** 16 +
    head.charCodeAt(i + 2) * 256 +
    head.charCodeAt(i + 3)
  const width = u32(16),
    height = u32(20)
  return width > 0 && height > 0 && width <= 4096 && height <= 4096 ? PNG + value : null
}

export function embeddedSvgSource(data: string): string | null {
  try {
    if (data.length > MAX_SVG_SOURCE * 4) return null
    if (data.startsWith(SVG)) return decodeURIComponent(data.slice(SVG.length))
    const prefix = 'data:image/svg+xml;base64,'
    if (data.startsWith(prefix))
      return new TextDecoder('utf-8', { fatal: true }).decode(
        Uint8Array.from(atob(data.slice(prefix.length)), ch => ch.charCodeAt(0)),
      )
  } catch {
    return null
  }
  return null
}

export function isResponseImageData(url: string): boolean {
  return url.startsWith(PNG) || url.startsWith(SVG) || url.startsWith('data:image/svg+xml;base64,')
}

/** History stays intact on screen, but past bitmap payloads are never resent as chat text. */
export function stripReplyBitmaps(text: string): string {
  return text
    .replace(/data:image\/png;base64,[A-Za-z0-9+/=]+/g, '[PNG image]')
    .replace(/^( {0,3})(?:```|~~~)png[^\r\n]*\r?\n[\s\S]*?^\1(?:```|~~~)[ \t]*(?=\r?$)/gm, '[PNG image]')
}
