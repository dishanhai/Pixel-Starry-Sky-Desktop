// Opt-in Electron acceptance run. Run this script as the Electron entry point after pnpm build.
// Creates a fresh disposable profile and a real read-only Codex session. Prints its receipts.
const { mkdtempSync, mkdirSync, writeFileSync, readFileSync } = require('node:fs')
const { tmpdir } = require('node:os')
const { join, resolve, dirname, basename } = require('node:path')
if (process.env.PIXELSKY_AOSK_LIVE !== '1') throw new Error('Set PIXELSKY_AOSK_LIVE=1 for the live Codex test')
const { app } = require('electron')
const reopen = process.env.PIXELSKY_AOSK_REOPEN
const dir = reopen ? resolve(reopen) : mkdtempSync(join(tmpdir(), 'pixelsky-aosk-acceptance-'))
if (dirname(dir) !== resolve(tmpdir()) || !/^pixelsky-aosk-acceptance-[a-zA-Z0-9]+$/.test(basename(dir)))
  throw Error('Expected an isolated acceptance profile')
const project = join(dir, 'AOSK acceptance')
if (!reopen) mkdirSync(project)
process.env.PIXELSKY_USER_DATA = join(dir, 'profile')
const base = resolve(__dirname, '..')
app.setAppPath(base)
const sleep = ms => new Promise(r => setTimeout(r, ms))
async function until(check, timeout = 15000) {
  const deadline = Date.now() + timeout
  do {
    const value = await check()
    if (value) return value
    await sleep(200)
  } while (Date.now() < deadline)
  throw Error('Timed out waiting for ' + String(check).slice(0, 200))
}
const title = 'AOSK acceptance'
async function smoke(win) {
  const wc = win.webContents
  const js = s => wc.executeJavaScript(s)
  const click = async text =>
    js(
      'Array.from(document.querySelectorAll("button,[role=button]")).find(b=>b.innerText.trim()===' +
        JSON.stringify(text) +
        ' && !b.disabled)?.click()',
    )
  const btn = text =>
    js(
      'Array.from(document.querySelectorAll("button")).some(b=>b.innerText.trim()===' +
        JSON.stringify(text) +
        ' && !b.disabled)',
    )
  const shot = async name => {
    const out = process.env.PIXELSKY_AOSK_SCREENSHOTS || dir
    mkdirSync(out, { recursive: true })
    writeFileSync(join(out, name + '.png'), (await wc.capturePage()).toPNG())
  }
  await until(() => js('!!window.pixelsky && document.querySelectorAll("button").length>10'))
  if (reopen) {
    const meta = JSON.parse(readFileSync(join(dir, 'receipt.json'), 'utf8'))
    const id = JSON.stringify(meta.sessionId)
    if (process.env.PIXELSKY_AOSK_BACKGROUND === '1') {
      // The first tab has a previously accepted real transcript, so only the independent model is called.
      const open = k =>
        js(
          'window.dispatchEvent(new CustomEvent("pixelsky:open-session",{detail:{sessionId:' +
            JSON.stringify(k) +
            '}}))',
        )
      await open(meta.sessionId)
      await until(() => js('!!document.querySelector("[aria-label=AI监测]")'))
      const snapshot = await js('window.pixelsky.engine.openSession(' + id + ')')
      const other = await js(
        'window.pixelsky.engine.createSession(' +
          JSON.stringify({ projectId: snapshot.snapshot.record.projectId, engine: 'codex', permissionMode: 'plan' }) +
          ')',
      )
      await open(other.id)
      await sleep(900)
      // Restore a bound, opted-in role through the same validated storage bridge as a detached console.
      await js(
        '(async()=>{const a=window.pixelsky.aosk,r=await a.load(' +
          id +
          ');return a.save(' +
          id +
          ', {...r.data,distill:true,backgroundRoutes:{language:"en",account:null,models:{distill:{source:"codex",model:"",providerId:null,groups:[]}}}},r.revision)})()',
      )
      const report = await until(async () => {
        const r = await js('window.pixelsky.aosk.load(' + id + ')')
        const p = r?.data.reports.findLast(p => p.delivery === 'background' && p.role === 'distill')
        if (p?.entries.some(e => e.kind === 'failure')) throw Error('Model failure: ' + JSON.stringify(p.entries))
        return p
      }, 110000)
      const after = await js('window.pixelsky.engine.openSession(' + id + ')')
      if (
        !report.model ||
        !report.entries.some(e => e.origin === 'model') ||
        after.snapshot.items.filter(i => i.kind === 'user').length !==
          snapshot.snapshot.items.filter(i => i.kind === 'user').length
      )
        throw Error('Missing a background model receipt, or an agent turn was replayed')
      await js(
        '(async()=>{const a=window.pixelsky.aosk,r=await a.load(' +
          id +
          ');return a.save(' +
          id +
          ', {...r.data,distill:false},r.revision)})()',
      )
      console.log(
        'AOSK_BACKGROUND',
        JSON.stringify({
          model: report.model,
          roles: [report.role],
          usage: report.usage,
          entries: report.entries.length,
          tabs: 2,
          newAgentTurns: 0,
        }),
      )
      return
    }
    if (process.env.PIXELSKY_AOSK_KEYBOARD === '1') {
      await js("window.pixelsky.window.snap('columns-2',0)")
      win.show()
      win.focus()
      await js('window.dispatchEvent(new CustomEvent("pixelsky:open-session",{detail:{sessionId:' + id + '}}))')
      await until(() =>
        js(
          '!!document.querySelector(".cm-content[contenteditable=true]") && !!document.querySelector("[aria-label=AI监测]")',
        ),
      )
      await js('document.querySelector(".cm-content[contenteditable=true]").focus()')
      await sleep(500)
      win.setContentSize(900, 740)
      await sleep(350)
      const key = async (keyCode, modifiers = []) => {
        wc.sendInputEvent({ type: 'keyDown', keyCode, modifiers })
        wc.sendInputEvent({ type: 'keyUp', keyCode, modifiers })
        await sleep(100)
      }
      const width = await js('innerWidth')
      if (width !== 900)
        throw Error(
          'Unexpected CSS viewport ' + width + ' content=' + win.getContentSize() + ' zoom=' + wc.getZoomFactor(),
        )
      await key('M', ['alt', 'shift'])
      await until(() => js('!!document.querySelector("[role=dialog][aria-label=任务控制台]")'))
      const inside = () => js('!!document.activeElement?.closest("[role=dialog][aria-label=任务控制台]")')
      const initialFocus = await inside()
      if (!initialFocus) throw Error('Shortcut opened the console without moving keyboard focus')
      if (await btn('启动编排')) throw Error('An empty draft can repeat the previously accepted task')
      await key('Tab')
      if (!(await inside())) throw Error('Tab did not move into the task console; initial focus inside=' + initialFocus)
      await js('new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))')
      const bounds = await js(
        '(()=>{const e=document.querySelector("[role=dialog][aria-label=任务控制台]").getBoundingClientRect();return {left:e.left,right:e.right,top:e.top,bottom:e.bottom,height:innerHeight}})()',
      )
      if (bounds.left < 0 || bounds.right > width || bounds.top < 0 || bounds.bottom > bounds.height)
        throw Error('Console clipped: ' + JSON.stringify(bounds))
      await shot('keyboard')
      await key('Escape')
      await until(() =>
        js(
          '!document.querySelector("[role=dialog][aria-label=任务控制台]") && !!document.activeElement?.closest(".cm-content")',
        ),
      )
      console.log(
        'AOSK_KEYBOARD',
        JSON.stringify({ width, bounds, initialFocus, tabInside: true, escapeRestored: true, staleGoalBlocked: true }),
      )
      return
    }
    const rec = await js('window.pixelsky.aosk.load(' + id + ')')
    const snap = await js('window.pixelsky.engine.openSession(' + id + ')')
    if (
      rec?.revision !== meta.revision ||
      rec.data.task.state !== 'completed' ||
      snap.snapshot.turnId ||
      snap.snapshot.items.filter(i => i.kind === 'user').length !== 1
    )
      throw Error('Restart altered the accepted task or replayed the turn')
    console.log('AOSK_RESTART', JSON.stringify({ revision: rec.revision, turns: 1, state: rec.data.task.state }))
    return
  }
  await until(() => btn('先不登录'))
  await click('先不登录')
  await until(async () => !(await btn('先不登录')))
  const projectId = await js(
    '(async()=>{const p=await window.pixelsky.engine.addProjects([' +
      JSON.stringify(project) +
      ']);return p.added[0].id})()',
  )
  const session = await js(
    'window.pixelsky.engine.createSession(' +
      JSON.stringify({ projectId, engine: 'codex', permissionMode: 'plan' }) +
      ')',
  )
  await js('window.pixelsky.engine.renameSession(' + JSON.stringify(session.id) + ',' + JSON.stringify(title) + ')')
  await js(
    'window.dispatchEvent(new CustomEvent("pixelsky:open-session",{detail:{sessionId:' +
      JSON.stringify(session.id) +
      '}}))',
  )
  await until(() => js('!!document.querySelector("[aria-label=AI监测]")'))
  const monitor = await js(
    '(()=>{const b=document.querySelector("[aria-label=AI监测]"); const r=b.getBoundingClientRect();const x=r.x+r.width/2, y=r.y+r.height/2; if(!b.contains(document.elementFromPoint(x,y))) throw Error("AI monitor is occluded");return {x:Math.round(x),y:Math.round(y)}})()',
  )
  wc.sendInputEvent({ type: 'mouseDown', button: 'left', clickCount: 1, ...monitor })
  wc.sendInputEvent({ type: 'mouseUp', button: 'left', clickCount: 1, ...monitor })
  await until(() => js('!!document.querySelector("[role=dialog] textarea")'))
  await js('new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))')
  await sleep(300)
  await shot('monitor')
  const goal = '这是实际会话验收。只回复 AOSK-OK，无需使用工具或修改文件。'
  await js(
    '(()=>{const e=document.querySelector("[role=dialog] textarea");Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,"value").set.call(e,' +
      JSON.stringify(goal) +
      ');e.dispatchEvent(new Event("input",{bubbles:true}))})()',
  )
  await until(() => btn('启动编排'))
  await click('启动编排')
  const load = () => js('window.pixelsky.aosk.load(' + JSON.stringify(session.id) + ')')
  const saved = await until(async () => {
    const rec = await load()
    const task = rec?.data.task
    if (task?.state === 'failed') throw Error('Execution failed: ' + JSON.stringify(task.events))
    return task && ['awaiting_verification', 'completed'].includes(task.state) && rec
  }, 120000)
  const snapshot = await js('window.pixelsky.engine.openSession(' + JSON.stringify(session.id) + ')')
  if (!snapshot.snapshot.items.some(i => i.kind === 'assistant' && i.text.includes('AOSK-OK')))
    throw Error('Missing Codex reply')
  if (saved.data.task.state !== 'completed') {
    await click('详细状态')
    await until(() => js('!!document.querySelector("[role=dialog] fieldset input[type=checkbox]")'))
    await js('document.querySelector("[role=dialog] fieldset input[type=checkbox]").click()')
    await click('确认所选证据满足本阶段验收条件')
  }
  const accepted = await until(async () => {
    const rec = await load()
    return rec?.data.task?.state === 'completed' && rec
  })
  await sleep(350)
  await shot('acceptance')
  const trace = await js('window.pixelsky.aosk.trace(' + JSON.stringify(session.id) + ')')
  if (!trace.some(e => e.type === 'turn_completed' && e.ref === accepted.data.task.stages[0].turnId))
    throw Error('Missing matching native completion')
  console.log(
    'AOSK_E2E',
    JSON.stringify({
      state: accepted.data.task.state,
      usage: accepted.data.task.spent,
      events: trace.length,
      revision: accepted.revision,
    }),
  )
  writeFileSync(join(dir, 'receipt.json'), JSON.stringify({ sessionId: session.id, revision: accepted.revision }))
}
app.once('browser-window-created', (_event, win) => {
  win.webContents.once('did-finish-load', async () => {
    let code = 0
    try {
      await smoke(win)
    } catch (error) {
      code = 1
      console.error(error)
      console.error(
        'Visible test surface:',
        await win.webContents.executeJavaScript('document.body.innerText.slice(-2000)').catch(() => ''),
      )
    } finally {
      console.log('Test profile:', dir)
      process.exitCode = code
      if (code)
        app.once('will-quit', event => {
          event.preventDefault()
          app.exit(code)
        })
      app.quit()
      setTimeout(() => app.exit(code), 4000).unref()
    }
  })
})
setTimeout(() => app.exit(2), 165000).unref()
require(join(base, 'out/main/index.js'))
