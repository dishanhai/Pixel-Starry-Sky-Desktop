import type { CodexNativeRemoteResult } from '@pixelsky/protocol'

/** Only the human pairing code may leave the engine host, never the opaque token or environment identity. */
export function parseNativePairing(stdout: string, now = Date.now()): CodexNativeRemoteResult {
  try {
    const result = JSON.parse(stdout) as { manualPairingCode?: unknown; expiresAt?: unknown } | null
    const code = result?.manualPairingCode
    const expires = result?.expiresAt
    if (typeof code !== 'string' || !/^[A-Za-z0-9-]{4,64}$/.test(code) ||
      typeof expires !== 'number' || !Number.isSafeInteger(expires)) return { status: 'failed' }
    const expiresAt = expires < 100_000_000_000 ? expires * 1000 : expires
    return expiresAt > now && expiresAt <= now + 60 * 60 * 1000
      ? { status: 'code', code, expiresAt }
      : { status: 'failed' }
  } catch {
    return { status: 'failed' }
  }
}
