import { execFileSync } from 'node:child_process'
import { createServer } from 'node:http'
import { join } from 'node:path'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { expect, it, vi } from 'vitest'
import { CodexProcess, object, string } from '../src/codex/process'

const cli = process.env.PIXELSKY_TEST_CODEX_EXE

it.skipIf(!cli)(
  'shares a live Codex turn between two clients, without stopping the daemon on disconnect',
  async () => {
    const home = mkdtempSync(join(tmpdir(), 'px-daemon-'))
    const env = { ...process.env, CODEX_HOME: home }
    const clients: CodexProcess[] = []
    const notifications: string[] = []
    let modelRequested = false
    // Only a loopback Responses fixture; no subscription, credentials or live model calls.
    const model = createServer((req, res) => {
      if (req.method !== 'POST' || !req.url?.endsWith('/responses')) {
        res.writeHead(404).end()
        return
      }
      modelRequested = true
      req.resume()
      res.writeHead(200, { 'content-type': 'text/event-stream' })
      res.flushHeaders()
    })
    try {
      await new Promise<void>(resolve => model.listen(0, '127.0.0.1', resolve))
      const a = model.address()
      if (!a || typeof a === 'string') throw new Error('Missing model fixture port')
      writeFileSync(
        join(home, 'config.toml'),
        [
          'model = "gpt-5.5"',
          'model_provider = "fixture"',
          '[model_providers.fixture]',
          'name = "Fixture"',
          'wire_api = "responses"',
          'supports_websockets = false',
          'stream_max_retries = 0',
          'request_max_retries = 0',
          `base_url = "http://127.0.0.1:${a.port}/v1"`,
        ].join('\n'),
      )
      execFileSync(cli!, ['app-server', 'daemon', 'start'], {
        env,
        stdio: ['ignore', 'pipe', 'pipe'],
        windowsHide: true,
        timeout: 30_000,
      })
      const connect = async (observe = false) => {
        const p = new CodexProcess(
          { command: cli!, args: [] },
          ['app-server', 'proxy'],
          home,
          env,
          {
            notification: method => {
              if (observe) notifications.push(method)
            },
            request: () => {},
            exit: () => {},
          },
          undefined,
          true,
        )
        clients.push(p)
        await p.initialize(true)
        return p
      }
      const desktop = await connect()
      const recording = await desktop.request('thread/start', {
        cwd: home,
        sandbox: 'read-only',
        approvalPolicy: 'never',
      })
      const threadId = string(object(recording.thread).id)
      const started = await desktop.request('turn/start', {
        threadId,
        input: [{ type: 'text', text: 'Local fixture. Do not run tools.' }],
      })
      const turnId = string(object(started.turn).id)
      expect(turnId).toBeTruthy()
      await vi.waitFor(() => expect(modelRequested).toBe(true), { timeout: 15_000 })
      const second = await connect(true)
      const resumed = await second.request('thread/resume', { threadId, config: { model_context_window: 64000 } })
      expect(object(resumed.thread).id).toBe(threadId)
      await desktop.close()
      const read = await second.request('thread/read', { threadId, includeTurns: true })
      expect(object(read.thread).turns).toEqual(
        expect.arrayContaining([expect.objectContaining({ id: turnId, status: 'inProgress' })]),
      )
      await second.request('turn/interrupt', { threadId, turnId })
      await vi.waitFor(() => expect(notifications).toContain('turn/completed'), { timeout: 10_000 })
    } finally {
      await Promise.allSettled(clients.map(p => p.close()))
      try {
        execFileSync(cli!, ['app-server', 'daemon', 'stop'], {
          env,
          stdio: 'ignore',
          windowsHide: true,
          timeout: 25_000,
        })
      } catch {}
      model.closeAllConnections()
      model.close()
      try {
        rmSync(home, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
      } catch (error) {
        // The Windows daemon package can still hold a temporary binary handle after stop.
        if (process.platform !== 'win32' || (error as NodeJS.ErrnoException).code !== 'EPERM') throw error
      }
    }
  },
  90_000,
)
