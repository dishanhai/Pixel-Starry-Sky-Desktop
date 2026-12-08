import { afterEach, expect, it, vi } from 'vitest'
import { readReplyLocally } from './readReplyLocally'

afterEach(() => vi.unstubAllGlobals())

function setup(voices: unknown[], speaking = false) {
  const speech = { getVoices: () => voices, speak: vi.fn(), cancel: vi.fn(), speaking }
  vi.stubGlobal('window', { speechSynthesis: speech })
  vi.stubGlobal('SpeechSynthesisUtterance', class { constructor(public text: string) {} })
  return speech
}

it('uses only a local voice, preferring the requested language', () => {
  const local = { lang: 'en-US', localService: true }
  const speech = setup([{ lang: 'en-US', localService: false }, local])
  const error = vi.fn()
  readReplyLocally('Reply', 'en-US', error)
  expect(speech.speak).toHaveBeenCalledWith(expect.objectContaining({ voice: local, text: 'Reply' }))
  expect(error).not.toHaveBeenCalled()
})
it('does not send text to a remote voice, and can stop ongoing playback', () => {
  const speech = setup([{ lang: 'en-US', localService: false }]), error = vi.fn()
  readReplyLocally('Reply', 'en-US', error)
  expect(speech.speak).not.toHaveBeenCalled()
  expect(error).toHaveBeenCalledOnce()
  const playing = setup([], true)
  readReplyLocally('Reply', 'en-US', error)
  expect(playing.cancel).toHaveBeenCalledOnce()
})
