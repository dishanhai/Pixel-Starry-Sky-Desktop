import { execFile } from 'node:child_process'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { openChatGptDesktop } from './chatgpt-desktop'

vi.mock('node:child_process', () => ({ execFile: vi.fn() }))

describe('ChatGPT Desktop handoff', () => {
  beforeEach(() => {
    vi.mocked(execFile).mockReset()
  })

  it('activates the official Windows app through its registered app ID', async () => {
    vi.mocked(execFile).mockImplementationOnce((_file, _args, _options, callback) => {
      callback?.(null, '', '')
      return {} as ReturnType<typeof execFile>
    })

    await openChatGptDesktop('win32')

    expect(execFile).toHaveBeenCalledWith(
      expect.stringMatching(/\\System32\\WindowsPowerShell\\v1\.0\\powershell\.exe$/),
      ['-NoProfile', '-NonInteractive', '-Command',
        expect.stringContaining("shell:AppsFolder\\OpenAI.Codex_2p2nqsd0c76g0!App")],
      { windowsHide: true, timeout: 10_000 },
      expect.any(Function),
    )
  })

  it('reports a missing app without silently opening web Work', async () => {
    vi.mocked(execFile).mockImplementationOnce((_file, _args, _options, callback) => {
      callback?.(Object.assign(new Error('not found'), { code: 44, cmd: "powershell.exe" }), '', '')
      return {} as ReturnType<typeof execFile>
    })

    await expect(openChatGptDesktop('win32')).rejects.toThrow('Microsoft Store')
    expect(execFile).toHaveBeenCalledTimes(1)
  })

  it('does not launch on unsupported platforms', async () => {
    await expect(openChatGptDesktop('linux')).rejects.toThrow('Windows only')
    expect(execFile).not.toHaveBeenCalled()
  })
})
