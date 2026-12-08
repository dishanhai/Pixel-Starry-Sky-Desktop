// Injected only into the isolated Electron test renderer. Keep layout reads and IPC
// outside the sampling loop: rAF is a renderer callback, not physical display timing.
function installRecorder(definitions) {
  const origin = performance.now()
  const records = definitions.map(([name, _expected, checks]) => ({ t_ms: 0, event: 'plan', case: name, checks }))
  let current
  let frame = 0

  function add(event, extra = {}) {
    records.push({ t_ms: performance.now() - origin, event, id: current.id, ...extra })
  }
  function progress(selector = current.target) {
    const element = document.querySelector(selector)
    return element ? Number(getComputedStyle(element).opacity) : 0
  }
  function sample() {
    if (document.hidden || current.samples.length >= 1200) {
      add('gap')
      return
    }
    const opacity = progress()
    // Reduced motion may switch directly between endpoint states. Measure the
    // distance from either endpoint, so an instantaneous state change isn't movement.
    const value = current.expected === 'static' ? Math.min(opacity, 1 - opacity) : opacity
    current.samples.push(value)
    add('sample', { progress: value })
    frame = requestAnimationFrame(sample)
  }
  function end() {
    if (!current || current.ended) return
    cancelAnimationFrame(frame)
    add('end')
    current.ended = true
  }
  document.addEventListener('visibilitychange', () => {
    if (document.hidden && current && !current.ended) {
      cancelAnimationFrame(frame)
      add('gap')
    }
  })
  window.__shdtMotion = {
    begin(name, expected, target) {
      current = { id: name, target, expected, samples: [], ended: false }
      add('begin', { case: name, expected })
      frame = requestAnimationFrame(sample)
    },
    progress,
    count: () => current.samples.length,
    intermediate: () => current.samples.some(value => value > 0.02 && value < 0.98),
    moving: () => current.samples.some(value => value > 0.02 && value < 0.98) && new Set(current.samples).size > 2,
    check(check, status) {
      add('check', { check, status })
    },
    end,
    records: () => records,
  }
}
module.exports = { installRecorder }
