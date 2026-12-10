import { afterEach, expect, it, vi } from 'vitest'

const caches = vi.hoisted(() => ({ view: vi.fn(), image: vi.fn() }))
vi.mock('./viewCache', () => ({
  dotRoomKey: (entry: { key: string }) => entry.key,
  dotViewCache: { retain: caches.view },
}))
vi.mock('./imageCache', () => ({ dotImageCache: { retain: caches.image } }))
vi.mock('./errors', () => ({ dotError: String }))
vi.mock('react', () => ({
  useEffect: () => undefined,
  useSyncExternalStore: (_subscribe: unknown, snapshot: () => unknown) => snapshot(),
}))

const offline = { eligible: false, retryable: true, errors: ['offline'], entries: [], unread: [] }
const ready = { eligible: true, errors: [], entries: [{ key: 'recovered' }], unread: [] }

async function setup(online: boolean) {
  vi.resetModules()
  vi.useFakeTimers()
  const catalog = vi.fn().mockResolvedValueOnce(offline).mockResolvedValue(ready)
  const window = Object.assign(new EventTarget(), {
    setTimeout,
    clearTimeout,
    pixelsky: { dotChat: { catalog }, engine: { onEvent: vi.fn() } },
  })
  const navigator = { onLine: online }
  const document = Object.assign(new EventTarget(), { visibilityState: 'visible' })
  vi.stubGlobal('window', window)
  vi.stubGlobal('document', document)
  vi.stubGlobal('navigator', navigator)
  const mod = await import('./store')
  mod.startDotDiscovery()
  await mod.refreshDots() // Joining the in-flight startup request does not start a second one.
  return { ...mod, window, catalog, navigator, document }
}

afterEach(() => {
  vi.clearAllTimers()
  vi.useRealTimers()
  vi.clearAllMocks()
  vi.unstubAllGlobals()
})

it('recovers an offline launch on online, without accepting a transient result as authorization revocation', async () => {
  const { window, navigator, catalog, refreshDots, useDots } = await setup(false)
  expect(useDots()).toMatchObject({ eligible: false, checked: false, retryable: true })
  expect(caches.view).not.toHaveBeenCalled()
  await vi.advanceTimersByTimeAsync(60_000)
  expect(catalog).toHaveBeenCalledOnce()
  navigator.onLine = true
  window.dispatchEvent(new Event('online'))
  await refreshDots()
  expect(useDots()).toMatchObject({ eligible: true, checked: true, entries: ready.entries })
  expect(caches.view).toHaveBeenCalledWith(new Set(['recovered']))
  await vi.advanceTimersByTimeAsync(120_000)
  expect(catalog).toHaveBeenCalledTimes(2)
})

it('retries an apparently online connection and stops when the catalog succeeds', async () => {
  const { catalog, useDots } = await setup(true)
  await vi.advanceTimersByTimeAsync(1_999)
  expect(catalog).toHaveBeenCalledOnce()
  await vi.advanceTimersByTimeAsync(1)
  expect(catalog).toHaveBeenCalledTimes(2)
  expect(useDots()).toMatchObject({ eligible: true, checked: true })
  await vi.advanceTimersByTimeAsync(120_000)
  expect(catalog).toHaveBeenCalledTimes(2)
})

it('does not keep polling a hidden window, but retries right away when visible', async () => {
  const { catalog, document, refreshDots } = await setup(true)
  document.visibilityState = 'hidden'
  document.dispatchEvent(new Event('visibilitychange'))
  await vi.advanceTimersByTimeAsync(120_000)
  expect(catalog).toHaveBeenCalledOnce()
  document.visibilityState = 'visible'
  document.dispatchEvent(new Event('visibilitychange'))
  await refreshDots()
  expect(catalog).toHaveBeenCalledTimes(2)
})

it('keeps the room mounted but marks it unavailable on a transient catalog IPC failure', async () => {
  const { catalog, refreshDots, useDots } = await setup(true)
  await refreshDots()
  expect(useDots()).toMatchObject({ eligible: true, checked: true, entries: ready.entries })
  catalog.mockRejectedValueOnce(new Error('temporary catalog IPC failure'))
  await refreshDots()
  expect(useDots()).toMatchObject({
    eligible: true, checked: false, retryable: true, entries: [{ key: 'recovered', status: 'unavailable' }],
  })
  expect(caches.view).toHaveBeenCalledOnce()
  await refreshDots()
  expect(useDots()).toMatchObject({ checked: true, entries: ready.entries })
})
