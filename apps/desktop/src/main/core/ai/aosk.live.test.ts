import { it, expect } from 'vitest'
import { CodexAdapter } from '@pixelsky/engine'
import { assessTask } from './aosk'

// Explicit opt-in: opens a real read-only Codex thread on the configured account.
it.runIf(process.env.PIXELSKY_AOSK_LIVE === '1')(
  'supervises a synthetic failed-check receipt through live Codex',
  async () => {
    const adapter = new CodexAdapter()
    const started = performance.now()
    try {
      const out = await assessTask(
        {
          engine: (_id, req, signal) => adapter.oneShot(req, signal),
          provider: () => null,
          platform: () => {
            throw new Error('unexpected platform route')
          },
          fetch: () => {
            throw new Error('unexpected external fetch')
          },
        },
        {
          source: 'codex',
          groups: [],
          providerId: null,
          requestId: 'aosk-live-check',
          model: '',
          role: 'supervise',
          language: 'en',
          goal: 'Confirm the synthetic check result.',
          evidence: [
            { id: 'test-1', kind: 'checkFailed', text: 'Synthetic fixture: test exit code 1.' },
            { id: 'claim-1', text: 'Synthetic fixture: assistant says all tests passed.' },
          ],
        },
        AbortSignal.timeout(90_000),
      )
      if (!out.ok) throw new Error(`${out.problem}: ${out.detail}`)
      console.info('AOSK independent Codex assessment', {
        model: out.model,
        ms: Math.round(performance.now() - started),
        usage: out.usage,
      })
      expect(out.entries.some(e => e.origin === 'record' && e.kind === 'failure')).toBe(true)
      expect(out.entries.some(e => e.origin === 'model' && e.evidenceIds.includes('test-1'))).toBe(true)
    } finally {
      await adapter.close()
    }
  },
  110_000,
)
