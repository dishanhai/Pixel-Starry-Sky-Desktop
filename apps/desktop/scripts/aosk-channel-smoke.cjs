// Opt-in acceptance run against the built Electron app, the real Codex adapter and two local channel members.
const { app } = require('electron')
// Production shutdown calls app.exit(0) after cleaning up its children.
// Preserve a failed acceptance status while keeping that shutdown path intact.
const nativeExit = app.exit.bind(app)
app.exit = code => nativeExit(code || process.exitCode || 0)
const { execFileSync } = require('node:child_process')
const { mkdtempSync, mkdirSync, writeFileSync, readFileSync, readdirSync, existsSync } = require('node:fs')
const { tmpdir } = require('node:os')
const { resolve, join, basename, dirname } = require('node:path')
if (process.env.PIXELSKY_AOSK_LIVE !== '1') throw Error('Set PIXELSKY_AOSK_LIVE=1 to run two live Codex turns')
const reopen = process.env.PIXELSKY_AOSK_REOPEN
const profile = reopen ? resolve(reopen) : mkdtempSync(join(tmpdir(), 'pixelsky-aosk-flow-'))
if (dirname(profile) !== resolve(tmpdir()) || !/^pixelsky-aosk-flow-[A-Za-z0-9]+$/.test(basename(profile)))
  throw Error('Expected an isolated flow test profile')
const repo = join(profile, 'repo')
const git = (...args) => execFileSync('git', args, { cwd: repo, encoding: 'utf8', windowsHide: true }).trim()
if (!reopen) {
  mkdirSync(repo)
  git('init', '-q')
  git(
    '-c',
    'user.name=AOSK smoke',
    '-c',
    'user.email=aosk@example.invalid',
    '-c',
    'commit.gpgsign=false',
    'commit',
    '--allow-empty',
    '-qm',
    'isolated fixture',
  )
}
const head = git('rev-parse', 'HEAD')
const base = resolve(__dirname, '..')
process.env.PIXELSKY_USER_DATA = join(profile, 'profile')
app.setAppPath(base)
const sleep = ms => new Promise(r => setTimeout(r, ms))
async function until(read, label, ms = 20000) {
  const end = Date.now() + ms
  do {
    const v = await read()
    if (v) return v
    await sleep(200)
  } while (Date.now() < end)
  throw Error('Timed out: ' + label)
}
async function smoke(win) {
  const js = s => win.webContents.executeJavaScript(s)
  // Functions below are local test code. Values cross the boundary only as JSON string literals.
  const call = (fn, ...args) => js('(' + fn.toString() + ')(...' + JSON.stringify(args) + ')')
  const findButton = label =>
    call(
      label => [...document.querySelectorAll('button')].some(b => b.innerText.trim() === label && !b.disabled),
      label,
    )
  const click = label =>
    call(
      label => [...document.querySelectorAll('button')].find(b => b.innerText.trim() === label && !b.disabled)?.click(),
      label,
    )
  if (reopen) {
    const prior = JSON.parse(readFileSync(join(profile, 'channel-receipt.json'), 'utf8'))
    const sessions = join(profile, 'profile', 'engine', 'sessions')
    const id = readdirSync(sessions).find(s => {
      const file = join(sessions, s, 'aosk.json')
      return existsSync(file) && JSON.parse(readFileSync(file, 'utf8')).data.flowRef?.messageId === prior.messageId
    })
    if (!id) throw Error('Missing persisted AOSK handoff')
    await until(() => js('!!window.pixelsky && document.querySelectorAll("button").length>10'), 'startup')
    await call(id => window.dispatchEvent(new CustomEvent('pixelsky:open-session', { detail: { sessionId: id } })), id)
    await until(() => js('!!document.querySelector("[aria-label=AI监测]")'), 'reopened composer')
    await js('document.querySelector("[aria-label=AI监测]").click()')
    await until(() => findButton('详细状态'), 'details')
    await click('详细状态')
    await until(
      () => js("[...document.querySelectorAll('summary')].some(e=>e.innerText.includes('移交本机频道草案'))"),
      'persisted handoff',
    )
    await js("[...document.querySelectorAll('summary')].find(e=>e.innerText.includes('移交本机频道草案')).click()")
    await until(() => findButton('打开流程与验收记录'), 'native link')
    await click('打开流程与验收记录')
    await until(
      () => js("!document.querySelector('[role=dialog]') && document.body.innerText.includes('FLOW-B=43') && document.body.innerText.includes('FLOW-A=42')"),
      'native receipts',
    )
    await sleep(500)
    const out = process.env.PIXELSKY_AOSK_SCREENSHOTS || profile
    mkdirSync(out, { recursive: true })
    writeFileSync(join(out, 'channel-acceptance.png'), (await win.webContents.capturePage()).toPNG())
    const count = await call(async ref => {
      const rows = (await window.pixelsky.channels.messages(ref.channelId)).messages
      const state = rows.find(m => m.id === ref.messageId)?.flow?.status
      return state === 'done' && rows.filter(m => m.kind === 'task' && m.flow?.messageId === ref.messageId).length
    }, prior)
    if (count !== 2) throw Error('Restart changed flow state or replayed a task')
    console.log(
      'AOSK_FLOW_REOPEN',
      JSON.stringify({ messageId: prior.messageId, state: 'done', tasks: count, profile }),
    )
    return
  }
  await until(() => findButton('先不登录'), 'first-launch screen')
  await click('先不登录')
  const session = await call(async path => {
    const api = window.pixelsky
    const projectId = (await api.engine.addProjects([path])).added[0].id
    const member = async name =>
      api.channels.saveMember(null, {
        name,
        projectId,
        copyId: null,
        engine: 'codex',
        mode: 'per-task',
        settings: { permissionMode: 'plan' },
        instructions:
          '本次的唯一交付物是算术题的文本答案。按频道支持的 JSON 答复格式直接交付，不使用工具，不修改文件。',
      })
    const members = [await member('Local A'), await member('Local B')]
    const channelId = await api.channels.create({ name: 'AOSK dual agent', projectId, memberIds: members })
    const s = await api.engine.createSession({ projectId, engine: 'codex', permissionMode: 'plan' })
    window.dispatchEvent(new CustomEvent('pixelsky:open-session', { detail: { sessionId: s.id } }))
    return { sessionId: s.id, channelId, members }
  }, repo)
  console.log('AOSK_FLOW_FIXTURE', JSON.stringify(session))
  await until(() => js('!!document.querySelector("[aria-label=AI监测]")'), 'composer')
  await js('document.querySelector("[aria-label=AI监测]").click()')
  await until(() => js('!!document.querySelector("[role=dialog] textarea")'), 'task input')
  await call(goal => {
    const e = document.querySelector('[role=dialog] textarea')
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(e, goal)
    e.dispatchEvent(new Event('input', { bubbles: true }))
  }, 'Phase 1: 算出 20+22。唯一交付物是文本，请在回复末尾用 json 代码块交付 {"task_done":true,"summary":"FLOW-A=你的答案","files":[]}，不用工具。\nPhase 2: 根据前步摘要将数值加一。唯一交付物是文本，回复末尾用同样的 json 代码块交付 task_done 为 true、summary 为 FLOW-B=你的答案、files 为空。')
  await click('详细状态')
  await until(() => js("!!document.querySelector('select option[value=staged]')"), 'modes')
  await js(
    "(()=>{const e=document.querySelector('select option[value=staged]').parentElement;e.value='staged';e.dispatchEvent(new Event('change',{bubbles:true}))})()",
  )
  await until(
    () => js("[...document.querySelectorAll('summary')].some(e=>e.innerText.includes('移交本机频道草案'))"),
    'channel handoff entry',
  )
  await js("[...document.querySelectorAll('summary')].find(e=>e.innerText.includes('移交本机频道草案')).click()")
  await call(id => {
    const e = [...document.querySelectorAll('select')].find(s => [...s.options].some(o => o.value === id))
    if (!e) throw Error('Fixture channel missing')
    e.value = id
    e.dispatchEvent(new Event('change', { bubbles: true }))
  }, session.channelId)
  await until(
    () =>
      js(
        "[...document.querySelectorAll('fieldset label')].filter(l=>['Local A','Local B'].includes(l.innerText.trim())).length===2",
      ),
    'two eligible members',
  )
  for (const name of ['Local A', 'Local B'])
    await call(
      name =>
        [...document.querySelectorAll('fieldset label')]
          .find(l => l.innerText.trim() === name)
          .querySelector('input')
          .click(),
      name,
    )
  await click('移交本机频道草案')
  const ref = await until(
    () => call(async id => (await window.pixelsky.aosk.load(id))?.data?.flowRef, session.sessionId),
    'persisted native draft link',
  )
  const snapshot = () =>
    call(async ref => {
      const rows = (await window.pixelsky.channels.messages(ref.channelId)).messages
      const msg = rows.find(m => m.id === ref.messageId)
      const tasks = rows.filter(m => m.kind === 'task' && m.flow?.messageId === ref.messageId)
      return {
        flow: msg.flow,
        tasks: tasks.map(t => ({ sessionId: t.sessionId, status: t.status, step: t.flow.stepId })),
      }
    }, ref)
  const action = a =>
    call((ref, a) => window.pixelsky.channels.flow(ref.channelId, { ...a, messageId: ref.messageId }), ref, a)
  const draft = await snapshot()
  if (
    draft.flow.status !== 'draft' ||
    draft.tasks.length ||
    draft.flow.steps.length !== 2 ||
    new Set(draft.flow.steps.map(s => s.memberId)).size !== 2 ||
    draft.flow.steps.some(s => !s.gate)
  )
    throw Error('Unexpected draft: ' + JSON.stringify(draft))
  const log = { channelId: ref.channelId, messageId: ref.messageId, events: [{ state: 'draft', tasks: 0 }] }
  let running = false
  try {
    await action({ type: 'start' })
    running = true
    for (const [i, stage] of draft.flow.steps.entries()) {
      const got = await until(
        async () => {
          const r = await snapshot(),
            s = r.flow.steps.find(s => s.id === stage.id)
          if (r.flow.status === 'paused' && s.status !== 'gated')
            throw Error(
              'Native pause: ' +
                JSON.stringify({
                  reason: r.flow.paused,
                  steps: r.flow.steps.map(x => ({ id: x.id, status: x.status, result: x.result })),
                  tasks: r.tasks,
                }),
            )
          return s.status === 'gated' && r
        },
        'native delivery and gate ' + stage.id,
        120000,
      )
      if (got.tasks.length !== i + 1) throw Error('Dependent stage dispatched before approval')
      const actual = got.flow.steps.find(s => s.id === stage.id)
      if (!actual.result?.summary?.includes(i ? 'FLOW-B=43' : 'FLOW-A=42'))
        throw Error('Delivery content mismatch: ' + JSON.stringify(actual.result))
      const id = got.tasks.find(t => t.step === stage.id).sessionId
      const receipt = await until(
        () =>
          call(async id => {
            const s = (await window.pixelsky.engine.openSession(id)).snapshot
            const stats = s.items.findLast(x => x.kind === 'turn_stats')
            return (
              s.state === 'idle' &&
              !!stats && {
                sessionId: id,
                turnId: stats.turnId,
                outcome: stats.outcome,
                engine: s.record.engine,
                mode: s.record.permissionMode,
              }
            )
          }, id),
        'Codex turn receipt ' + stage.id,
        25000,
      )
      log.events.push({ state: 'gated', stage: stage.id, summary: actual.result.summary, receipt })
      console.log('AOSK_FLOW_GATE', JSON.stringify(log.events.at(-1)))
      await action({ type: 'gate', stepId: stage.id, decision: 'approve' })
    }
    await until(async () => (await snapshot()).flow.status === 'done', 'final native acceptance')
    running = false
    if (git('rev-parse', 'HEAD') !== head || git('status', '--porcelain')) throw Error('Read-only fixture changed')
    log.events.push({ state: 'done', worktree: 'clean' })
    writeFileSync(join(profile, 'channel-receipt.json'), JSON.stringify(log, null, 2))
    console.log('AOSK_FLOW_COMPLETE', JSON.stringify(log))
  } finally {
    if (running) {
      const state = await snapshot()
      console.log(
        'AOSK_FLOW_STOP',
        JSON.stringify({ status: state.flow.status, paused: state.flow.paused, tasks: state.tasks }),
      )
      if (!['done', 'stopped'].includes(state.flow.status)) await action({ type: 'stop' })
    }
  }
}
app.once('browser-window-created', (_, win) =>
  win.webContents.once('did-finish-load', async () => {
    let code = 0
    try {
      await smoke(win)
    } catch (e) {
      code = 1
      console.error(e)
      console.error(
        'Fixture UI:',
        await win.webContents.executeJavaScript('document.body.innerText.slice(-2400)').catch(() => ''),
      )
    } finally {
      console.log('Test profile:', profile)
      process.exitCode = code
      app.quit()
      setTimeout(() => app.exit(code), 4000).unref()
    }
  }),
)
setTimeout(() => app.exit(2), 330000).unref()
require(join(base, 'out/main/index.js'))
