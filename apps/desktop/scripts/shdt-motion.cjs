const assert = require('node:assert/strict')
const { existsSync, mkdirSync, readFileSync, writeFileSync } = require('node:fs')
const { basename, join, resolve } = require('node:path')
const { app, screen } = require('electron')
const { installRecorder } = require('./shdt-motion-recorder.cjs')

const { PIXELSKY_SHDT_DIR: scratch, PIXELSKY_SHDT_OUT: out, PIXELSKY_SHDT_NODE: node } = process.env
if (!scratch || !/^pixelsky-shdt-profile-[a-zA-Z0-9]+$/.test(basename(scratch)) || !out || !node)
  throw Error('Run shdt-motion.mjs to create an isolated test profile.')
const desktop = resolve(__dirname, '..')
const profile = join(scratch, 'app-profile')
const home = join(scratch, 'test-home')
const appData = join(home, 'AppData', 'Roaming')
const localData = join(home, 'AppData', 'Local')
const codexHome = join(home, '.codex')
const projectPath = join(scratch, 'SHDT fixture')
const engineDir = join(profile, 'engine')
for (const dir of [engineDir, appData, localData, codexHome, projectPath]) mkdirSync(dir, { recursive: true })
Object.assign(process.env, {
  PIXELSKY_USER_DATA: profile,
  HOME: home,
  USERPROFILE: home,
  APPDATA: appData,
  LOCALAPPDATA: localData,
  CODEX_HOME: codexHome,
  CODEX_SQLITE_HOME: codexHome,
  CLAUDE_CONFIG_DIR: join(home, '.claude'),
})
app.setPath('appData', appData)
const loader = join(__dirname, 'shdt-motion-codex.cjs').replaceAll('\\', '/')
const rpcLog = join(scratch, 'fixture-rpc.jsonl')
const fixtureTurn = join(scratch, 'fixture-turn.json')
writeFileSync(
  join(engineDir, 'engine-settings.json'),
  JSON.stringify({
    defaults: { engine: 'codex' },
    paths: { codex: node },
    env: {
      codex: {
        NODE_OPTIONS: '--require "' + loader + '"',
        FAKE_CODEX_MOTION_STREAM: '1',
        FAKE_CODEX_LOG: rpcLog,
        FAKE_CODEX_MOTION_TURN: fixtureTurn,
      },
    },
    options: { codex: { codexSharedHost: false, inputPrediction: 'off' } },
    cloudModelCatalog: false,
  }),
  { flag: 'wx' },
)
app.setAppPath(desktop)

const definitions = [
  ['inspector.open', 'motion', ['motion.progress', 'front-end.fit']],
  ['inspector.reverse', 'motion', ['motion.interrupted', 'motion.progress', 'state.reopened']],
  ['inspector.close-keyboard', 'motion', ['motion.progress', 'focus.restore', 'state.inert']],
  ['inspector.switch-back', 'motion', ['session.isolation', 'stream.same-turn', 'motion.progress']],
  ['inspector.reduced-motion', 'static', ['motion.system-reduce', 'state.open']],
  ['composer.stop-narrow', 'static', ['front-end.fit', 'keyboard.activation', 'stream.stopped']],
]
const activeTab = '[data-tab-host] > div:not([inert])'
const toggle = '[data-conversation-info-toggle]'
const rail = activeTab + ' [data-conversation-info]'
const stop = activeTab + ' [data-composer-style] button:is([aria-label="停止"],[aria-label="Stop"])'
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))

async function scenario(win) {
  const wc = win.webContents
  const call = (fn, ...args) => wc.executeJavaScript('(' + fn.toString() + ')(...' + JSON.stringify(args) + ')')
  const record = (method, ...args) => call((m, a) => window.__shdtMotion[m](...a), method, args)
  async function until(label, check, timeout = 4000) {
    const deadline = performance.now() + timeout
    do {
      const value = await check()
      if (value) return value
      await sleep(16)
    } while (performance.now() < deadline)
    throw Error('Timed out: ' + label)
  }
  async function mouse(selector) {
    const pos = await until('visible hit target ' + selector, () =>
      call(s => {
        // The first-run dialog can arrive after the workbench rendered underneath.
        const guide = document.querySelector('[role="dialog"][aria-labelledby="guide-title"]')
        if (guide) {
          guide.querySelector('footer > button')?.click()
          return null
        }
        const el = document.querySelector(s)
        if (!el) return null
        el.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'instant' })
        const { x, y, width, height } = el.getBoundingClientRect()
        const pos = { x: Math.round(x + width / 2), y: Math.round(y + height / 2) }
        return el.contains(document.elementFromPoint(pos.x, pos.y)) ? pos : null
      }, selector),
    )
    wc.sendInputEvent({ type: 'mouseDown', button: 'left', clickCount: 1, ...pos })
    wc.sendInputEvent({ type: 'mouseUp', button: 'left', clickCount: 1, ...pos })
  }
  async function key(keyCode) {
    wc.sendInputEvent({ type: 'keyDown', keyCode })
    if (keyCode === 'Enter') wc.sendInputEvent({ type: 'char', keyCode })
    wc.sendInputEvent({ type: 'keyUp', keyCode })
  }
  async function focus(selector) {
    assert(
      await call(s => {
        const el = document.querySelector(s)
        el?.focus({ preventScroll: true })
        return el && document.activeElement === el
      }, selector),
      'Failed to focus ' + selector,
    )
  }
  const showing = () => call(s => !!document.querySelector(s + '[data-motion-open]'), rail)
  const presented = async () => (await showing()) && (await record('progress', rail)) === 1
  const opacityInFlight = () => record('intermediate')
  const streamed = () =>
    call(selector => {
      const text = document.querySelector(selector)?.textContent ?? ''
      return Math.max(0, ...Array.from(text.matchAll(/SHDT-STREAM-(\d+)/g), x => Number(x[1])))
    }, activeTab)
  const verified = []
  let current
  const confirm = async (name, fn) => {
    try {
      await fn()
      await record('check', name, 'pass')
      verified.push({ case: current, check: name, status: 'pass' })
    } catch (error) {
      await record('check', name, 'fail')
      verified.push({ case: current, check: name, status: 'fail', error: error.message })
      throw error
    }
  }
  async function run(i, fn, target = rail) {
    const [name, expected] = definitions[i]
    current = name
    await record('begin', name, expected, target)
    try {
      await fn()
    } finally {
      await record('end')
    }
  }
  const finishMotion = () => record('end')
  const shot = async name => writeFileSync(join(out, name + '.png'), (await wc.capturePage()).toPNG(), { flag: 'wx' })
  const realOpen = () => mouse(toggle)
  const device = screen.getDisplayMatching(win.getBounds())
  const media = async (motion, theme) => {
    if (!wc.debugger.isAttached()) wc.debugger.attach('1.1')
    await wc.debugger.sendCommand('Emulation.setEmulatedMedia', {
      features: [
        { name: 'prefers-reduced-motion', value: motion },
        { name: 'prefers-color-scheme', value: theme },
      ],
    })
    await call(() => {
      document.documentElement.dataset.motion = 'system'
    })
  }
  let failed
  try {
    win.unmaximize()
    win.setMinimumSize(640, 540)
    win.setContentSize(1120, 780)
    win.show()
    win.focus()
    await until(
      'visible workbench',
      () => call(() => !!window.pixelsky && document.hasFocus() && !document.hidden),
      12_000,
    )
    await call(() => {
      Array.from(document.querySelectorAll('button'))
        .find(b =>
          /^(先不登录|稍后再设置|Skip sign in|Set up later|Continue without signing in)$/i.test(b.textContent.trim()),
        )
        ?.click()
    })
    await media('no-preference', 'light')
    await call(installRecorder, definitions)
    const [a, b] = await call(async path => {
      const engine = window.pixelsky.engine
      const projectId = (await engine.addProjects([path])).added[0].id
      const result = []
      for (const title of ['SHDT 主对话', 'SHDT 对照对话']) {
        const { id } = await engine.createSession({
          projectId,
          engine: 'codex',
          model: 'fake-codex',
          permissionMode: 'plan',
          platform: false,
        })
        await engine.renameSession(id, title)
        result.push(id)
      }
      return result
    }, projectPath)
    const row = id => '[data-session-row="' + id + '"] > button'
    const session = id =>
      call(s => document.querySelector('[data-conversation-info-toggle]')?.dataset.conversationInfoToggle === s, id)
    const select = async id => {
      await until('session row', () => call(s => !!document.querySelector(s), row(id)))
      await mouse(row(id))
      await until('selected session', () => session(id))
    }
    const turn = () => call(async id => (await window.pixelsky.engine.openSession(id)).snapshot.turnId, a)
    if (process.env.PIXELSKY_CODEX_MODS_SMOKE === '1') {
      await require('./codex-mods-smoke.cjs')({ call, until, mouse, focus, key, media, select, shot, realOpen,
        a, b, rail, out, wc, win, projectPath, turn, verified })
      return 0
    }
    await select(a)
    await until('composer ready', () => call(() => !!document.querySelector('.cm-content[contenteditable=true]')))
    await focus('.cm-content[contenteditable=true]')
    await wc.insertText('SHDT motion fixture')
    await until('composer send enabled', () =>
      call(() => document.querySelector('[data-composer-send]')?.getAttribute('aria-disabled') === 'false'),
    )
    await mouse('[data-composer-send]')
    const turnId = await until('turn started', turn, 12_000)
    await until('visible streaming delta', async () => (await streamed()) > 0)

    await run(0, async () => {
      await confirm('motion.progress', async () => {
        await realOpen()
        await until('open animation settled', presented)
        await finishMotion()
        assert(await record('moving'), 'The opened rail never showed advancing opacity.')
      })
      await confirm('front-end.fit', async () => {
        assert(
          await call(s => {
            const e = document.querySelector(s)
            const box = e.getBoundingClientRect()
            return e.scrollWidth <= e.clientWidth + 1 && box.left >= 0 && box.right <= innerWidth + 1
          }, rail),
          'Open rail spills out of the viewport.',
        )
      })
    })
    await shot('inspector-open')

    await run(1, async () => {
      await confirm('motion.interrupted', async () => {
        await realOpen()
        await until('closing reached an interior opacity', opacityInFlight)
        assert(await call(s => document.querySelector(s)?.inert, rail), 'Closing rail must be retained and inert.')
        await realOpen()
      })
      await confirm('motion.progress', async () => {
        await until('reversed rail settles at open', presented)
        await finishMotion()
        assert(await record('moving'), 'Reversal did not show partial opacity.')
      })
      await confirm('state.reopened', async () => {
        assert(await call(s => document.querySelectorAll(s + '[data-motion-open]').length === 1, rail))
      })
    })

    await run(2, async () => {
      await focus(rail + ' button')
      await key('Escape')
      await confirm('state.inert', async () => {
        await until('inert exit', () => call(s => !!document.querySelector(s)?.inert, rail))
      })
      await confirm('motion.progress', async () => {
        await until('exit finished', () => call(s => !document.querySelector(s), rail))
        await finishMotion()
        assert(await record('moving'), 'No actual exit animation before the rail was removed.')
      })
      await confirm('focus.restore', async () => {
        assert(await call(s => document.activeElement?.matches(s), toggle))
      })
    })
    await realOpen()
    await until('rail ready for tab switch', presented)
    const previousDelta = await streamed()
    await select(b)
    const isolated = !(await showing()) && (await streamed()) === 0
    const aTab = '[data-tab-host="' + a + '"] > div:not([inert])'
    await run(
      3,
      async () => {
        await select(a)
        await until('session rail restored', presented)
        await until('return animation settled', async () => (await record('progress', aTab)) === 1)
        await finishMotion()
        await confirm('motion.progress', async () => {
          assert(await record('moving'), 'The restored tab did not show a transition.')
        })
        await confirm('session.isolation', async () => {
          assert(isolated, 'The active stream/rail leaked into session B.')
        })
        await confirm('stream.same-turn', async () => {
          await until('stream continues', async () => (await streamed()) > previousDelta)
          assert.equal(await turn(), turnId, 'Switching sessions replaced the running turn.')
        })
      },
      aTab,
    )

    win.setContentSize(870, 720)
    await media('reduce', 'dark')
    await realOpen()
    await until('reduced motion closes immediately', () => call(s => !document.querySelector(s), rail))
    await run(4, async () => {
      await realOpen()
      await until('reduced motion open', presented)
      await until('reduced motion sampled', async () => (await record('count')) >= 3)
      await finishMotion()
      await confirm('motion.system-reduce', async () => {
        assert(
          await call(
            s =>
              matchMedia('(prefers-reduced-motion: reduce)').matches &&
              document.documentElement.dataset.motion === 'system' &&
              getComputedStyle(document.querySelector(s)).transitionProperty === 'none',
            rail,
          ),
        )
        assert.equal(await record('intermediate'), false, 'Reduced mode produced a partial rail frame.')
      })
      await confirm('state.open', async () => {
        assert(await showing())
      })
    })
    await shot('inspector-narrow-reduced')

    await run(5, async () => {
      await confirm('front-end.fit', async () => {
        assert(
          await call(
            (s, r) => {
              const button = document.querySelector(s)
              if (!button || button.disabled || !button.getAttribute('aria-label') || !document.querySelector(r))
                return false
              const box = button.getBoundingClientRect()
              return (
                innerWidth <= 870 &&
                box.height >= 24 &&
                box.width >= 24 &&
                box.left >= 0 &&
                box.right <= innerWidth &&
                box.top >= 0 &&
                box.bottom <= innerHeight &&
                button.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2))
              )
            },
            stop,
            rail,
          ),
          'Stop action must be visible and hittable with the rail open at 870 CSS px.',
        )
      })
      await confirm('keyboard.activation', async () => {
        await until('narrow stable condition sampled', async () => (await record('count')) >= 3)
        await focus(stop)
        assert(await call(s => document.querySelector(s)?.tabIndex === 0, stop), 'Stop is not in the keyboard order.')
        await key('Enter')
        await until('stop control removed', () => call(s => !document.querySelector(s), stop))
      })
      await finishMotion()
      await confirm('stream.stopped', async () => {
        const snapshot = await call(async id => (await window.pixelsky.engine.openSession(id)).snapshot, a)
        assert.equal(snapshot.turnId, null, 'Keyboard activation did not stop the engine turn.')
        const requests = readFileSync(rpcLog, 'utf8')
          .trim()
          .split('\n')
          .map(line => JSON.parse(line))
        const native = JSON.parse(readFileSync(fixtureTurn, 'utf8'))
        assert(
          requests.some(
            m =>
              m.method === 'turn/interrupt' &&
              m.params.threadId === native.threadId &&
              m.params.turnId === native.turnId,
          ),
          'No interrupt RPC for the original native turn.',
        )
      })
    })
  } catch (error) {
    failed = error.message
    console.error(error)
    await shot('failure').catch(() => {})
  } finally {
    const rows = await record('records').catch(() => [])
    writeFileSync(
      join(out, 'motion.jsonl'),
      [
        {
          schema: 'shdt.motion.v1',
          clock: 'capture-relative-monotonic',
          source: 'pixelsky-electron',
          mode: 'runtime',
          sample_kind: 'callback',
        },
        ...rows,
      ]
        .map(x => JSON.stringify(x))
        .join('\n') + '\n',
      { flag: 'wx' },
    )
    const receipt = {
      fixture: 'fake Codex stream / real Electron workbench',
      samples: rows.filter(r => r.event === 'sample').length,
      sampleSource:
        'renderer requestAnimationFrame callback; target CSS opacity (distance from endpoints for static checks); not display/GPU time',
      electron: process.versions.electron,
      refreshRateHz: device.displayFrequency ?? null,
      nativeScaleFactor: device.scaleFactor,
      checks: verified,
      failure: failed ?? null,
    }
    writeFileSync(join(out, 'receipt.json'), JSON.stringify(receipt, null, 2) + '\n', { flag: 'wx' })
    console.log(JSON.stringify(receipt))
    if (wc.debugger.isAttached()) wc.debugger.detach()
  }
  return failed ? 1 : 0
}

let started = false
app.on('browser-window-created', (_, win) => {
  win.webContents.on('did-finish-load', async () => {
    if (started || !win.webContents.getURL().startsWith('file:')) return
    if (!(await win.webContents.executeJavaScript('!!window.pixelsky'))) return
    started = true
    const code = await scenario(win).catch(error => {
      console.error(error)
      return 1
    })
    app.exit(code)
  })
})
setTimeout(() => {
  if (!existsSync(join(out, 'receipt.json'))) {
    const failure = 'Renderer or run never completed; capture unavailable.'
    console.error('SHDT:', failure)
    writeFileSync(join(out, 'receipt.json'), JSON.stringify({ failure, samples: null, checks: [] }, null, 2) + '\n', {
      flag: 'wx',
    })
  }
  app.exit(2)
}, 55_000).unref()
require(join(desktop, 'out/main/index.js'))
