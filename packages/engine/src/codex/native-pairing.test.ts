import { expect, it } from 'vitest'
import { parseNativePairing } from './native-pairing'

const now = 1796700000000
it('returns only the short-lived manual code from native JSON', () => {
  const value = { pairingCode: 'opaque-server-secret', manualPairingCode: 'ABC2-7F9K', expiresAt: now / 1000 + 120, environmentId: 'private-host' }
  expect(parseNativePairing(JSON.stringify(value), now)).toEqual({
    status: 'code', code: 'ABC2-7F9K', expiresAt: now + 120000,
  })
})
it.each([
  ['native JSON is missing', 'Pairing code: ABC2-7F9K'],
  ['no manual code', JSON.stringify({ pairingCode: 'opaque', manualPairingCode: null, expiresAt: now + 120000 })],
  ['expired', JSON.stringify({ manualPairingCode: 'ABCD', expiresAt: now - 1 })],
  ['bad characters', JSON.stringify({ manualPairingCode: 'abc def', expiresAt: now + 120000 })],
])('fails closed when %s', (_reason, text) => {
  expect(parseNativePairing(text, now)).toEqual({ status: 'failed' })
})
