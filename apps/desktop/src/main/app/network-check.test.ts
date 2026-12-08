import { describe, expect, it, vi } from 'vitest'
import { checkAppNetwork } from './network-check'

describe('workspace network check', () => {
  it('uses the reported IP region, not the serving data center, and sends no credentials', async () => {
    const probe = vi.fn(async () => new Response('ip=2001:db8::1\r\ncolo=SJC\r\nloc=TW\r\n'))
    const result = await checkAppNetwork(probe)
    expect(result).toMatchObject({ publicIp: '2001:db8::1', regionCode: 'TW' })
    expect(probe).toHaveBeenCalledWith('https://www.cloudflare.com/cdn-cgi/trace', expect.objectContaining({
      cache: 'no-store', credentials: 'omit', redirect: 'error', signal: expect.any(AbortSignal),
    }))
  })

  it.each([
    ['bad IP', 'ip=invalid\nloc=US', null],
    ['unknown region', 'ip=192.0.2.1\nloc=XX', '192.0.2.1'],
    ['no region', 'ip=192.0.2.1\ncolo=LAX', '192.0.2.1'],
  ])('does not infer a region: %s', async (_case, body, publicIp) => {
    const result = await checkAppNetwork(async () => new Response(body))
    expect(result).toMatchObject({ publicIp, regionCode: null })
  })

  it('keeps local results when offline or blocked', async () => {
    const offline = await checkAppNetwork(async () => { throw new Error('offline') })
    const blocked = await checkAppNetwork(async () => new Response('ip=192.0.2.1\nloc=US', { status: 503 }))
    expect(offline).toEqual({ localIps: expect.any(Array), publicIp: null, regionCode: null })
    expect(blocked).toEqual(offline)
  })
})
