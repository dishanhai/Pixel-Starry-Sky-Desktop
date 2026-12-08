import { expect, it, vi } from 'vitest'
import { oauthCallback } from './authorization'

vi.mock('electron', () => ({}))

it('binds the authorization response to state and the issued client', () => {
  expect(oauthCallback(new URLSearchParams('state=bad&code=code&client_id=oaiapp_new'), 'valid')).toBeNull()
  expect(oauthCallback(new URLSearchParams('state=valid&code=code&client_id=oaiapp_new'), 'valid'))
    .toEqual({ code: 'code', clientId: 'oaiapp_new' })
  expect(() => oauthCallback(new URLSearchParams('state=valid&code=code&client_id=oaiapp_wrong'), 'valid', 'oaiapp_old'))
    .toThrow('invalid')
  expect(() => oauthCallback(new URLSearchParams('state=valid&error=access_denied'), 'valid')).toThrow('declined')
})
