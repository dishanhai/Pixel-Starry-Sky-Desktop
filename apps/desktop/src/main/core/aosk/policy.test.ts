import { expect, it } from 'vitest'
import { sensitiveInstruction } from './policy'
it('identifies explicit irreversible instructions requiring a stage admission decision', () => {
  expect(sensitiveInstruction('Review the diff.\ngit push origin main --force')).toContain('git push')
  expect(sensitiveInstruction('请永久删除生产数据库')).toBeDefined()
  expect(sensitiveInstruction('禁止强制推送\n只读检查分支')).toBeUndefined()
  expect(sensitiveInstruction('Run the test suite')).toBeUndefined()
})
