import { describe, expect, it } from 'vitest'
import { supportsChatGptDot } from '../src/dot'
describe('Dot subscription eligibility', () => {
  it.each(['plus', ' PLUS ', 'pro', 'prolite', 'promax', ' PRO '])('shows Dot for %s', plan =>
    expect(supportsChatGptDot(plan)).toBe(true),
  )
  it.each(['free', 'team', 'enterprise', 'unknown', null, undefined])('hides Dot for %s', plan =>
    expect(supportsChatGptDot(plan)).toBe(false),
  )
})
