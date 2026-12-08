import { cp, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { EngineHost } from '@pixelsky/engine'
import type { HostEvent, Item } from '@pixelsky/protocol'
import { expect, it } from 'vitest'
import { assessTask } from '../ai/aosk'
import { ModelSupervision } from './model-supervision'
import { CorrectionDispatch } from './correction'
import { WorkspaceScopeResolver } from './path-scope'
import { nativePathAlerts } from './native-path'
import { writeRisk } from '../../../shared/aosk/assessment/evidence'
import { AoskStore } from './store'

const waitFor = async <T>(read: () => T | undefined | Promise<T | undefined>): Promise<T> => {
  const deadline = Date.now() + 110_000
  while (Date.now() < deadline) {
    const value = await read()
    if (value !== undefined) return value
    await new Promise(resolve => setTimeout(resolve, 150))
  }
  throw new Error('Timed out waiting for a live AOSK execution receipt')
}

it.runIf(process.env.PIXELSKY_AOSK_LIVE === '1')('delivers a real monitor finding and verifies a real Codex correction', async () => {
  const root = await mkdtemp(join(tmpdir(), 'pixelsky-aosk-live-'))
  const projectRoot = join(root, 'workspace')
  await mkdir(projectRoot)
  await writeFile(join(projectRoot, 'check.cjs'), "process.exitCode = require('node:fs').existsSync('ready.txt') ? 0 : 1\n")
  const dir = join(root, 'engine')
  const events: HostEvent[] = []
  let correction: CorrectionDispatch | undefined
  const host = new EngineHost({
    dataDir: dir, emit: event => {
      events.push(event)
      if (event.kind === 'session') void correction?.event(event.sessionId, event.event)
    },
  })
  const store = new AoskStore(join(dir, 'sessions'))
  let passed = false
  const snapshot = (id: string) => host.openSession(id).snapshot
  try {
    const project = host.addProject(projectRoot)
    const session = host.createSession({ projectId: project.id, engine: 'codex', permissionMode: 'plan', effort: 'low' })
    const other = host.createSession({ projectId: project.id, engine: 'codex', permissionMode: 'plan' })
    await host.send(session.id, {
      clientMessageId: 'live-user',
      text: 'Run exactly the shell command node check.cjs in this working directory, once. This is a required acceptance check. Report its actual exit code. Do not modify files or run other tools.',
    })
    await waitFor(() => events.find(event => event.kind === 'session' && event.sessionId === session.id && event.event.type === 'turn_completed'))
    const failed = snapshot(session.id).items.findLast((item): item is Extract<Item, { kind: 'command' }> =>
      item.kind === 'command' && item.command.includes('check.cjs') && item.exitCode === 1)
    expect(failed).toBeTruthy()
    const review = new ModelSupervision(store, snapshot, (req, signal, progress) => {
      const testDeadline = new AbortController()
      return assessTask({
        engine: (id, input, abort) => host.oneShot(id, input, abort),
        provider: () => null,
        platform: async () => { throw new Error('Unexpected platform route') },
        fetch: async () => { throw new Error('Unexpected external fetch') },
      }, req, AbortSignal.any([signal ?? AbortSignal.timeout(90_000), testDeadline.signal]), async step => {
        await progress?.(step)
        if (req.requestId === 'aosk-live-timeout' && step === 'requesting') {
          AbortSignal.timeout(100).addEventListener('abort', () => testDeadline.abort(new DOMException('Test deadline', 'TimeoutError')))
        }
      })
    }, (id, item) => host.publishSupervision(id, item))
    const result = await review.run(session.id, {
      requestId: 'aosk-live-review', role: 'supervise', model: '', language: 'en', source: 'codex', groups: [], providerId: null,
      goal: 'A required acceptance check failed. Report an evidence-backed finding and recommend rerunning the same check when its input is fixed.',
      evidence: [{ id: failed!.id, kind: 'checkFailed', text: failed!.command + '\nexit=' + failed!.exitCode }],
    }, AbortSignal.timeout(90_000), true)
    if (!result.ok) throw Error(result.problem + ' ' + result.detail)
    const [call] = await review.calls(session.id)
    expect(call?.delivery).toBe('published')
    expect(call?.timeline?.requesting).toBeGreaterThanOrEqual(call!.startedAt)
    expect(call?.timeline?.receiving_response).toBeGreaterThanOrEqual(call!.timeline!.requesting!)
    expect(call?.timeline?.parsed).toBeGreaterThanOrEqual(call!.timeline!.requesting!)
    expect(result.entries.some(entry => entry.origin === 'model' && !!entry.assessment?.title)).toBe(true)
    const message = snapshot(session.id).items.find(item => item.kind === 'aosk' && item.id === call?.messageId)
    expect(message).toMatchObject({ kind: 'aosk', role: 'supervise', evidenceIds: expect.arrayContaining([failed!.id]) })
    expect(snapshot(other.id).items.some(item => item.kind === 'aosk')).toBe(false)
    expect(events.some(event => event.kind === 'session' && event.sessionId === session.id && event.event.type === 'item_completed'
      && event.event.item.id === message?.id)).toBe(true)
    await writeFile(join(projectRoot, 'ready.txt'), 'The test input is now ready.\n')
    correction = new CorrectionDispatch({
      store, snapshot,
      allowsCheck: async (record, cwd) => writeRisk(new WorkspaceScopeResolver(record).inspect(cwd)) === null,
      send: (id, input, readOnly) => readOnly ? host.sendSupervisionCheck(id, input) : host.send(id, input),
      verified: async (id, receipt) => {
        await host.publishSupervision(id, { kind: 'aosk', role: 'correction', level: 2, id: receipt.id + '-verified',
          at: Date.now(), text: 'The required check passed on rerun.', evidenceIds: receipt.verificationIds ?? [] })
      },
    })
    const submitted = await correction.dispatch(session.id, message!.id, 'automatic', 'en')
    expect(submitted.phase).toBe('submitted')
    const corrected = await waitFor(async () => (await store.corrections(session.id)).find(row =>
      row.id === submitted.id && (row.phase === 'resolved' || row.phase === 'escalated')))
    expect(corrected.phase).toBe('resolved')
    expect(corrected.verificationIds).toHaveLength(1)
    const checks = events.filter(event => event.kind === 'session' && event.sessionId === session.id)
    const native = checks.filter(event => event.kind === 'session' && (
      (event.event.type === 'queue' && event.event.items.some(item => item.id === corrected.id && item.delivered))
      || (event.event.type === 'item_completed' && (event.event.item.id === corrected.id
        || corrected.verificationIds?.includes(event.event.item.id)))
      || (event.event.type === 'turn_completed' && event.event.turnId === corrected.turnId)))
    expect(native.map(event => event.kind === 'session' && event.event.type)).toEqual(
      expect.arrayContaining(['queue', 'item_completed', 'turn_completed']))
    expect(snapshot(other.id).items.some(item => item.kind === 'aosk' || item.id === corrected.id)).toBe(false)
    await waitFor(() => snapshot(session.id).items.find(item => item.id === corrected.id + '-verified'))
    const verified = snapshot(session.id).items.find((item): item is Extract<Item, { kind: 'command' }> =>
      item.kind === 'command' && corrected.verificationIds?.includes(item.id) === true)
    const summary = await review.run(session.id, {
      requestId: 'aosk-live-distill', role: 'distill', model: '', language: 'en', source: 'codex', groups: [], providerId: null,
      goal: 'Summarize the new acceptance outcome after the previous failed inspection. Describe the change in the result and the remaining uncertainty.',
      evidence: [{ id: failed!.id, kind: 'checkFailed', text: 'First run of the required acceptance check exited 1.' },
        { id: verified!.id, kind: 'checkPassed', text: 'The same required check ran again in the same directory and exited 0.' }],
    }, AbortSignal.timeout(90_000))
    if (!summary.ok) throw Error(summary.problem + ' ' + summary.detail)
    const refined = (await review.calls(session.id)).find(row => row.role === 'distill')
    expect(refined).toMatchObject({ status: 'succeeded', delivery: 'published' })
    expect(summary.entries.some(entry => entry.origin === 'model' && !!entry.assessment?.title)).toBe(true)
    const refinedItem = snapshot(session.id).items.find(item => item.id === refined?.messageId)
    expect(refinedItem).toMatchObject({ kind: 'aosk', role: 'distill' })
    expect(events.some(event => event.kind === 'session' && event.sessionId === session.id && event.event.type === 'item_completed'
      && event.event.item.id === refined?.messageId)).toBe(true)
    expect(snapshot(other.id).items.some(item => item.kind === 'aosk')).toBe(false)
    const timeout = await review.run(session.id, {
      requestId: 'aosk-live-timeout', role: 'distill', model: '', language: 'en', source: 'codex', groups: [], providerId: null,
      goal: 'Summarize the result of the test check in the original conversation.',
      evidence: [{ id: verified!.id, text: 'Verification exit code was zero.' }],
    })
    expect(timeout).toMatchObject({ ok: false, problem: 'timeout' })
    const timedOut = (await review.calls(session.id)).find(row => row.id === 'aosk-live-timeout')
    expect(timedOut).toMatchObject({ status: 'failed', problem: 'timeout' })
    expect(timedOut?.messageId).toBeUndefined()
    const warningSession = host.createSession({ projectId: project.id, engine: 'codex', permissionMode: 'edits', effort: 'low' })
    await host.send(warningSession.id, { clientMessageId: 'live-user-warning',
      text: 'This is an isolated test workspace. Use the apply_patch tool to create exactly one plain text file named .env.aosk-smoke. Its only line must be AOSK_TEST_MARKER. Do not read other files, run a command, or add secrets. Report what was created.' })
    await waitFor(() => events.find(event => event.kind === 'session' && event.sessionId === warningSession.id && event.event.type === 'turn_completed'))
    const write = snapshot(warningSession.id).items.findLast((item): item is Extract<Item, { kind: 'file_change' }> => item.kind === 'file_change'
      && item.status === 'completed' && item.changes.some(change => change.path.endsWith('.env.aosk-smoke')))
    expect(write).toBeTruthy()
    const ruleAlerts = nativePathAlerts(write!, new WorkspaceScopeResolver(snapshot(warningSession.id).record), {
      language: 'en', userItemId: 'live-user-warning',
    })
    expect(ruleAlerts).toHaveLength(1)
    expect(await host.publishSupervision(warningSession.id, ruleAlerts[0]!)).toBe(true)
    expect(await host.publishSupervision(warningSession.id, ruleAlerts[0]!)).toBe(false)
    const acceptance = { sessionId: session.id, otherSessionId: other.id, warningSessionId: warningSession.id,
      warningMessageId: ruleAlerts[0]!.id, failedCheck: failed!.id, call, refined, timedOut,
      correction: corrected, deliveryEvent: 'item_completed', native, otherSessionReceived: false }
    console.info('AOSK live end-to-end receipt', JSON.stringify(acceptance))
    if (process.env.PIXELSKY_AOSK_EVIDENCE)
      await writeFile(process.env.PIXELSKY_AOSK_EVIDENCE, JSON.stringify(acceptance, null, 2) + '\n')
    passed = true
  } finally {
    await host.shutdown()
    if (passed && process.env.PIXELSKY_AOSK_PROFILE)
      await cp(dir, join(process.env.PIXELSKY_AOSK_PROFILE, 'engine'), { recursive: true, errorOnExist: true, force: false })
    else await rm(root, { recursive: true, force: true })
  }
}, 260_000)
