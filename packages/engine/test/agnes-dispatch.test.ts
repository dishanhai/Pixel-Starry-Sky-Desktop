import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it, vi } from 'vitest'
import { AgnesForeignRegistration, registerBundledDispatch, dispatchHookState } from '../src/codex/agnes-dispatch'
import type { run } from '../src/exec'

const pluginId = 'pixelsky-agnes-dispatch@pixelsky-agnes-builtin'
const bundle = realpathSync(fileURLToPath(new URL('../assets/agnes-dispatch/', import.meta.url)))
const version: string = JSON.parse(readFileSync(join(bundle, '.codex-plugin', 'plugin.json'), 'utf8')).version
const trusted = {
  source: 'plugin',
  pluginId,
  eventName: 'preToolUse',
  matcher: '^((collaboration[.:])?(spawn_agent|Agent)|collaborationspawn_agent)$',
  enabled: true,
  trustStatus: 'trusted',
}
const hooks = (hook: Record<string, unknown>) => ({ data: [{ hooks: [hook] }] })
describe('Agnes native dispatch trust', () => {
  it('distinguishes changed or unapproved hooks from missing and unavailable checks', () => {
    expect(dispatchHookState(hooks(trusted), 'preToolUse')).toBe('ok')
    expect(dispatchHookState(hooks(trusted), 'postToolUse')).toBe('missing')
    expect(dispatchHookState(hooks({ ...trusted, eventName: 'postToolUse', trustStatus: 'managed' }), 'postToolUse')).toBe('ok')
    expect(dispatchHookState(null, 'preToolUse')).toBe('unavailable')
    expect(dispatchHookState(hooks({ ...trusted, enabled: false }), 'preToolUse')).toBe('disabled')
    for (const status of ['modified', 'untrusted']) {
      expect(dispatchHookState(hooks({ ...trusted, trustStatus: status }), 'preToolUse')).toBe(status)
    }
    for (const change of [{ source: 'user' }, { pluginId: 'another-plugin' }, { matcher: 'Bash' }]) {
      expect(dispatchHookState(hooks({ ...trusted, ...change }), 'preToolUse')).toBe('missing')
    }
  })
})
describe('Agnes built-in registration', () => {
  const launcher = { command: 'codex', args: [] }
  const env = { CODEX_HOME: '/test/codex-home' }
  const result = (data: unknown) => ({ ok: true, started: true, stdout: JSON.stringify(data), stderr: '', error: null })
  const recognized = { name: 'pixelsky-agnes-builtin', root: bundle, marketplaceSource: { sourceType: 'local' } }

  it('sets up only the bundled files through Codex, once for concurrent opens', async () => {
    const cmd = vi
      .fn<typeof run>()
      .mockResolvedValueOnce(result({ marketplaces: [] }))
      .mockResolvedValueOnce(result({ marketplaceName: 'pixelsky-agnes-builtin' }))
      .mockResolvedValueOnce(result({ installed: [] }))
      .mockResolvedValueOnce(result({ pluginId, version }))
    await Promise.all([
      registerBundledDispatch(launcher, env, bundle, cmd),
      registerBundledDispatch(launcher, env, bundle, cmd),
    ])
    expect(cmd.mock.calls.map(([, args]) => args)).toEqual([
      ['plugin', 'marketplace', 'list', '--json'],
      ['plugin', 'marketplace', 'add', bundle, '--json'],
      ['plugin', 'list', '--marketplace', 'pixelsky-agnes-builtin', '--json'],
      ['plugin', 'add', pluginId, '--json'],
    ])
    expect(cmd.mock.calls.every(call => call[2] === env)).toBe(true)
  })

  it('uses unscoped listing only on older Codex that does not accept --marketplace', async () => {
    const cmd = vi
      .fn<typeof run>()
      .mockResolvedValueOnce(result({ marketplaces: [recognized] }))
      .mockResolvedValueOnce({
        ok: false,
        started: true,
        stdout: '',
        stderr: "error: unexpected argument '--marketplace' found",
        error: 'exit 2',
      })
      .mockResolvedValueOnce(result({ installed: [{ pluginId, enabled: true, version }] }))
    await expect(registerBundledDispatch(launcher, env, bundle, cmd)).resolves.toEqual({ replaced: null })
    expect(cmd.mock.calls.slice(1).map(([, args]) => args)).toEqual([
      ['plugin', 'list', '--marketplace', 'pixelsky-agnes-builtin', '--json'],
      ['plugin', 'list', '--json'],
    ])
  })

  it('updates an enabled stale copy through native add', async () => {
    const cmd = vi
      .fn<typeof run>()
      .mockResolvedValueOnce(result({ marketplaces: [recognized] }))
      .mockResolvedValueOnce(result({ installed: [{ pluginId, enabled: true, version: '0.1.4' }] }))
      .mockResolvedValueOnce(result({ pluginId, version }))
    await registerBundledDispatch(launcher, env, bundle, cmd)
    expect(cmd.mock.calls[2][1]).toEqual(['plugin', 'add', pluginId, '--json'])
  })

  it('旧登记是另一份像素星空或文件夹已没了：自动换到当前位置（docs/ui/codex-subagent-model.md §11）', async () => {
    const other = mkdtempSync(join(tmpdir(), 'agnes-other-'))
    try {
      mkdirSync(join(other, '.codex-plugin'))
      writeFileSync(join(other, '.codex-plugin', 'plugin.json'), JSON.stringify({ name: 'pixelsky-agnes-dispatch' }))
      for (const old of [other, join(other, 'gone')]) {
        const cmd = vi
          .fn<typeof run>()
          .mockResolvedValueOnce(result({ marketplaces: [{ ...recognized, root: old }] }))
          .mockResolvedValueOnce(result({ removed: true }))
          .mockResolvedValueOnce(result({ marketplaceName: 'pixelsky-agnes-builtin' }))
          .mockResolvedValueOnce(result({ installed: [{ pluginId, enabled: true, version }] }))
        await expect(registerBundledDispatch(launcher, env, bundle, cmd)).resolves.toEqual({ replaced: old })
        expect(cmd.mock.calls.slice(1, 3).map(([, args]) => args)).toEqual([
          ['plugin', 'marketplace', 'remove', 'pixelsky-agnes-builtin', '--json'],
          ['plugin', 'marketplace', 'add', bundle, '--json'],
        ])
      }
    } finally {
      rmSync(other, { recursive: true, force: true })
    }
  })

  it('别人的同名登记不覆盖，除非用户同意替换的就是这一条', async () => {
    const git = { name: 'pixelsky-agnes-builtin', marketplaceSource: { sourceType: 'git', url: 'https://x/fork' } }
    const foreign = vi.fn<typeof run>().mockResolvedValue(result({ marketplaces: [git] }))
    const error = await registerBundledDispatch(launcher, env, bundle, foreign).catch((e: unknown) => e)
    expect(error).toBeInstanceOf(AgnesForeignRegistration)
    expect((error as AgnesForeignRegistration).location).toBe('https://x/fork')
    expect(foreign).toHaveBeenCalledOnce()
    // 同意的是别的位置：还是不动
    await expect(registerBundledDispatch(launcher, env, bundle, foreign, 'https://x/other')).rejects.toThrow(
      '不是像素星空自带的',
    )
    const agreed = vi
      .fn<typeof run>()
      .mockResolvedValueOnce(result({ marketplaces: [git] }))
      .mockResolvedValueOnce(result({ removed: true }))
      .mockResolvedValueOnce(result({ marketplaceName: 'pixelsky-agnes-builtin' }))
      .mockResolvedValueOnce(result({ installed: [{ pluginId, enabled: true, version }] }))
    await expect(registerBundledDispatch(launcher, env, bundle, agreed, 'https://x/fork')).resolves.toEqual({
      replaced: 'https://x/fork',
    })
  })

  it('Codex 0.169 的列表不带 marketplaceSource：同一位置照常通过，不替换（以前一直报「指向另一位置」）', async () => {
    const cmd = vi
      .fn<typeof run>()
      .mockResolvedValueOnce(result({ marketplaces: [{ name: 'pixelsky-agnes-builtin', root: bundle }] }))
      .mockResolvedValueOnce(result({ installed: [{ pluginId, enabled: true, version }] }))
    await expect(registerBundledDispatch(launcher, env, bundle, cmd)).resolves.toEqual({ replaced: null })
    expect(cmd).toHaveBeenCalledTimes(2)
  })

  it('登记的文件夹被删了、Codex 列表整个失败：删掉这条再登记到当前位置', async () => {
    const stderr =
      'Error: failed to load marketplace(s):\n- `pixelsky-agnes-builtin` at \\\\?\\D:\\old\\agnes: marketplace root does not contain a supported manifest\n'
    const cmd = vi
      .fn<typeof run>()
      .mockResolvedValueOnce({ ok: false, started: true, stdout: '', stderr, error: 'failed' })
      .mockResolvedValueOnce(result({ removed: true }))
      .mockResolvedValueOnce(result({ marketplaces: [] }))
      .mockResolvedValueOnce(result({ marketplaceName: 'pixelsky-agnes-builtin' }))
      .mockResolvedValueOnce(result({ installed: [{ pluginId, enabled: true, version }] }))
    await expect(registerBundledDispatch(launcher, env, bundle, cmd)).resolves.toEqual({ replaced: 'D:\\old\\agnes' })
    expect(cmd.mock.calls[1][1]).toEqual(['plugin', 'marketplace', 'remove', 'pixelsky-agnes-builtin', '--json'])
  })

  it('never reenables a disabled plugin', async () => {
    const disabled = vi
      .fn<typeof run>()
      .mockResolvedValueOnce(result({ marketplaces: [recognized] }))
      .mockResolvedValueOnce(result({ installed: [{ pluginId, enabled: false }] }))
    await expect(registerBundledDispatch(launcher, env, bundle, disabled)).rejects.toThrow('已停用')
    expect(disabled).toHaveBeenCalledTimes(2)
  })
})
