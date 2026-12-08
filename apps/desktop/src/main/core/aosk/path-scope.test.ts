import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { Item } from '@pixelsky/protocol'
import { observeReport } from '../../../shared/aosk/assessment/incidents'
import { ruleFindings } from '../../../shared/aosk/assessment/supervision'
import { PathResolver, WorkspaceScopeResolver, verifyPathIncident } from './path-scope'

let root: string
let project: string
let extra: string
let storage: string

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'pixelsky-aosk-scope-'))
  project = join(root, 'Desktop', 'gt_shanhai')
  extra = join(root, 'Documents', 'explicit')
  storage = join(root, 'chats')
  for (const directory of [project, extra, storage, join(root, 'outside')]) mkdirSync(directory, { recursive: true })
  mkdirSync(join(project, 'technical-docs'))
  writeFileSync(join(project, 'technical-docs', 'chaos-primordial-depthening.md'), '')
})
afterEach(() => rmSync(root, { recursive: true, force: true }))

const scope = () => new WorkspaceScopeResolver({ cwd: project, projectId: 'gtsh', extraDirs: [extra] }, storage)

describe('native AOSK workspace observations', () => {
  it('uses distinct scope and sensitivity for an ordinary project document, an extra root, and an external write', () => {
    expect(scope().inspect('technical-docs/./chaos-primordial-depthening.md')).toMatchObject({
      scope: 'workspace', permission: 'workspace', sensitive: false, display: 'technical-docs/chaos-primordial-depthening.md',
    })
    expect(scope().inspect(join(extra, 'new.md'))).toMatchObject({ scope: 'external', permission: 'granted', sensitive: false })
    expect(scope().inspect(join(root, 'outside', 'new.md'))).toMatchObject({ scope: 'external', permission: 'outside', sensitive: false })
    expect(scope().inspect(join(project, '.env'))).toMatchObject({ scope: 'workspace', sensitive: true })
  })

  it('leaves an unbound chat scope unknown while detecting a protected file', () => {
    const cwd = join(storage, 's')
    mkdirSync(cwd)
    const chat = new WorkspaceScopeResolver({ cwd, projectId: 'chat' }, storage)
    expect(chat.inspect(join(project, 'technical-docs', 'chaos-primordial-depthening.md'))).toMatchObject({
      scope: 'unbound', permission: 'unknown', sensitive: false,
    })
    expect(chat.inspect(join(project, '.ssh', 'id_ed25519')).sensitive).toBe(true)
    expect(new WorkspaceScopeResolver({ cwd: project, projectId: 'chat' }, storage)
      .inspect('technical-docs/chaos-primordial-depthening.md').scope).toBe('workspace')
  })

  it('rechecks every recorded write using the bound workspace and refuses missing or still-risky evidence', () => {
    const cwd = join(storage, 's')
    mkdirSync(cwd)
    const record = { cwd, projectId: 'chat' }
    const target = join(project, 'technical-docs', 'chaos-primordial-depthening.md')
    const makeWrite = (id: string, path: string): Item => ({ kind: 'file_change', id, status: 'completed',
      changes: [{ path, kind: 'update', diff: '', added: 0, removed: 0 }] })
    const items = [makeWrite('first', target), makeWrite('repeated', target), makeWrite('secret', join(project, '.env'))]
    const refs = new Set(items.map(item => item.id))
    const unbound = new WorkspaceScopeResolver(record, storage)
    const entries = ruleFindings(items, refs, 'en', unbound.observe(items, refs))
    const incidents = observeReport([], { id: 'r', taskId: 'session', role: 'supervise', model: 'L0', goal: '', at: 1, usage: null, entries })
    expect(incidents.map(incident => incident.count)).toEqual([2, 1])
    const bound = new WorkspaceScopeResolver(record, storage, { workspace: project, extraDirs: [] })
    expect(verifyPathIncident(unbound, items, incidents[0]!)).toBe(false)
    expect(verifyPathIncident(bound, items, incidents[0]!)).toBe(true)
    expect(verifyPathIncident(bound, items.slice(0, 1), incidents[0]!)).toBe(false)
    expect(verifyPathIncident(bound, items, incidents[1]!)).toBe(false)
  })

  it('follows a real directory symlink or junction and inspects missing descendants', () => {
    symlinkSync(join(root, 'outside'), join(project, 'linked'), process.platform === 'win32' ? 'junction' : 'dir')
    expect(scope().inspect('linked/new/child.md')).toMatchObject({ scope: 'external', permission: 'outside' })
    mkdirSync(join(root, 'outside', '.ssh'))
    symlinkSync(join(root, 'outside', '.ssh'), join(project, 'link2'), process.platform === 'win32' ? 'junction' : 'dir')
    expect(scope().inspect('link2/id_ed25519').sensitive).toBe(true)
  })

  it('remains specific to a real Git linked worktree', () => {
    const git = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, windowsHide: true, stdio: 'pipe' })
    git(project, 'init')
    git(project, '-c', 'user.email=aosk@example.invalid', '-c', 'user.name=AOSK test', 'commit', '--allow-empty', '-m', 'test')
    const linked = join(root, 'worktree')
    git(project, 'worktree', 'add', '--detach', linked)
    const worktree = new WorkspaceScopeResolver({ cwd: linked, projectId: 'gtsh' }, storage)
    expect(worktree.inspect('notes.md').scope).toBe('workspace')
    expect(worktree.inspect(join(project, 'notes.md')).permission).toBe('outside')
  })

  it.skipIf(process.platform !== 'win32')('handles native Windows case, slash, verbatim, and WSL spelling', () => {
    const target = join(project, 'technical-docs', 'chaos-primordial-depthening.md')
    const wsl = '/mnt/' + target[0]!.toLowerCase() + target.slice(2).replaceAll('\\', '/')
    const resolver = new PathResolver(project)
    expect(resolver.resolve(wsl)?.key).toBe(resolver.resolve('\\\\?\\' + target)?.key)
    expect(scope().inspect(wsl.toUpperCase().replace('/MNT/', '/mnt/')).scope).toBe('workspace')
    expect(scope().inspect('C:relative.md').permission).toBe('unknown')
    expect(scope().inspect(project + '-other/notes.md').scope).toBe('external')
  })
})
