import { expect, it } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { I18nProvider } from '@/i18n/I18nProvider'
import { SvgBlock } from '@/ui/markdown/SvgBlock'
import { MAX_SVG_SOURCE } from '../../../../shared/types/response-images'
import { svgDrawingPrompts } from './svgDrawingPrompts'
import { svgDrawingSource } from './svgDrawingTest'

const diagram = '<svg viewBox="0 0 100 40"><circle cx="20" cy="20" r="8"/><path d="M28 20Q50 2 72 20"/><circle cx="80" cy="20" r="8"/></svg>'

it('accepts raw or fenced SVG and uses the existing isolated vector preview', () => {
  const fence = String.fromCharCode(96).repeat(3)
  expect(svgDrawingSource(diagram)).toBe(diagram)
  const source = svgDrawingSource([fence + 'svg', diagram, fence].join('\n'))
  expect(source).toBe(diagram)
  const html = renderToStaticMarkup(<I18nProvider><SvgBlock code={source!} /></I18nProvider>)
  expect(html).toContain('src="data:image/svg+xml;')
  expect(html).not.toContain('<circle')
})

it.each([
  'data:image/png;base64,iVBORw0KGgo=',
  '![PNG](https://example.test/test.png)',
  '<svg><circle/>',
  '<!DOCTYPE svg><svg><circle/></svg>',
  '<svg><image href="data:image/png;base64,iVBORw0KGgo="/></svg>',
  '<svg><use href="https://example.test/test.svg#icon"/></svg>',
  '<svg><script>ignored</script></svg>',
  '<svg><!--' + 'x'.repeat(MAX_SVG_SOURCE) + '--></svg>',
])('rejects a non-standalone or invalid SVG reply (%#)', reply => {
  expect(svgDrawingSource(reply)).toBeNull()
})

it('keeps separate SVG prompts and the full self-contained cloud voyage challenge', () => {
  expect(svgDrawingPrompts.map(item => item.id)).toEqual([
    'svg-drawing', 'svg-pelican', 'svg-christmas', 'svg-qin-chariot', 'svg-cloud-voyage',
  ])
  const voyage = svgDrawingPrompts[4].prompt
  expect(voyage).toContain('请自行设定六类糖各有多少颗')
  expect(voyage).not.toContain('数量统计如下表')
  expect(voyage).toContain('最坏情况记录板')
  expect(voyage).toContain('飞机机头方向依次为左、右、左')
  expect(voyage).toContain('底部放一个核验条')
  expect(svgDrawingPrompts.every(item => item.prompt.endsWith('不用外链、脚本、嵌入位图或 HTML。'))).toBe(true)
})
