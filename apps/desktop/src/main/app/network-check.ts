import { isIP } from 'node:net'
import { networkInterfaces } from 'node:os'
import type { AppNetworkCheck } from '../../shared/types/app-info'

const TRACE = 'https://www.cloudflare.com/cdn-cgi/trace'

export async function checkAppNetwork(fetcher: (url: string, options: RequestInit) => Promise<Response>): Promise<AppNetworkCheck> {
  const localIps = [...new Set(Object.values(networkInterfaces()).flatMap(entries =>
    (entries ?? []).filter(entry => !entry.internal).map(entry => entry.address),
  ))]
  let publicIp: string | null = null
  let regionCode: string | null = null
  try {
    const res = await fetcher(TRACE, {
      cache: 'no-store',
      credentials: 'omit',
      redirect: 'error',
      signal: AbortSignal.timeout(4500),
    })
    if (res.ok) {
      const body = await res.text()
      const ip = body.match(/^ip=([^\r\n]+)\r?$/m)?.[1]
      const loc = body.match(/^loc=([A-Z]{2})\r?$/m)?.[1]
      if (ip && isIP(ip)) {
        publicIp = ip
        if (loc && loc !== 'XX' && loc !== 'ZZ') regionCode = loc
      }
    }
  } catch {
    // Local interface results remain useful when the probe is blocked or offline.
  }
  return { localIps, publicIp, regionCode }
}
