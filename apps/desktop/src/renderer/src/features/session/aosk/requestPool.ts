import type { AoskModelResult } from '../../../../../shared/types/ai'

interface InFlight {
  controller: AbortController
  result: Promise<AoskModelResult>
  listeners: number
}
/** Per mounted session. Identical requests share a provider call; cancellation is per listener. */
export class AssessmentPool {
  private pending = new Map<string, InFlight>()
  run(
    key: string,
    signal: AbortSignal,
    launch: (signal: AbortSignal) => Promise<AoskModelResult>,
  ): Promise<AoskModelResult> {
    const cancelled: AoskModelResult = { ok: false, problem: 'cancelled', detail: '' }
    if (signal.aborted) return Promise.resolve(cancelled)
    let entry = this.pending.get(key)
    if (!entry) {
      const controller = new AbortController()
      const result = Promise.resolve().then(() => (controller.signal.aborted ? cancelled : launch(controller.signal)))
      entry = { controller, result, listeners: 0 }
      this.pending.set(key, entry)
    }
    const op = entry
    op.listeners++
    return new Promise((resolve, reject) => {
      let done = false
      const release = () => {
        if (done) return false
        done = true
        signal.removeEventListener('abort', stop)
        op.listeners--
        if (op.listeners === 0 && this.pending.get(key) === op) this.pending.delete(key)
        return true
      }
      const stop = () => {
        if (!release()) return
        if (!op.listeners) op.controller.abort()
        resolve(cancelled)
      }
      signal.addEventListener('abort', stop, { once: true })
      op.result.then(
        result => {
          if (release()) resolve(result)
        },
        error => {
          if (release()) reject(error)
        },
      )
    })
  }
}
