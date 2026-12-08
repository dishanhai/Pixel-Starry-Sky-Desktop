import type { EngineEvent } from '@pixelsky/protocol'

interface Attempt {
  client: string
  turn: string | null
  remaining: number | null
  minutes: number | null
  requests: Map<string, number>
  used: number
  stopRequested: boolean
  timer?: ReturnType<typeof setTimeout>
  idle?: ReturnType<typeof setTimeout>
}

/** A stop request targets a native turn ID, never the subsequently active turn. */
export class AoskWatchdog {
  private readonly attempts = new Map<string, Attempt>()
  constructor(
    private readonly stop: (id: string, turn: string, reason: 'timeout' | 'budget') => void,
    private readonly idle?: (id: string, turn: string) => void,
  ) {}

  arm(id: string, client: string, remaining: number | null, minutes: number | null) {
    this.disarm(id)
    this.attempts.set(id, {
      client,
      remaining,
      minutes,
      turn: null,
      requests: new Map(),
      used: 0,
      stopRequested: false,
    })
  }

  disarm(id: string) {
    clearTimeout(this.attempts.get(id)?.timer)
    clearTimeout(this.attempts.get(id)?.idle)
    this.attempts.delete(id)
  }

  close() {
    for (const id of this.attempts.keys()) this.disarm(id)
  }

  event(id: string, event: EngineEvent) {
    const a = this.attempts.get(id)
    if (!a) return
    const request = (reason: 'timeout' | 'budget') => {
      if (!a.turn || a.stopRequested || this.attempts.get(id) !== a) return
      a.stopRequested = true
      this.stop(id, a.turn, reason)
    }
    if (
      event.type === 'item_completed' &&
      event.item.kind === 'user' &&
      event.item.id === a.client &&
      event.item.turnId &&
      !a.turn
    ) {
      a.turn = event.item.turnId
      if (a.minutes !== null) a.timer = setTimeout(() => request('timeout'), a.minutes * 60000)
    }
    if (event.type === 'turn_completed' && event.turnId === a.turn) {
      this.disarm(id)
      return
    }
    if (a.turn && this.idle) {
      if (event.type === 'approval_request' || (event.type === 'status' && event.state === 'waiting')) {
        clearTimeout(a.idle)
        a.idle = undefined
      } else if (
        event.type === 'item_completed' ||
        event.type === 'item_started' ||
        event.type === 'approval_resolved'
      ) {
        if (a.idle) a.idle.refresh()
        else
          a.idle = setTimeout(() => {
            if (a.turn) this.idle?.(id, a.turn)
          }, 180000)
      } else if (event.type === 'item_delta') a.idle?.refresh()
    }
    if (event.type === 'request_usage' && a.remaining !== null && a.turn && event.request.turnId === a.turn) {
      const r = event.request
      const tokens = r.input + r.cacheRead + r.cacheWrite
      if (!Number.isSafeInteger(tokens) || tokens <= 0) return
      const previous = a.requests.get(r.messageId) ?? 0
      if (tokens <= previous) return
      a.requests.set(r.messageId, tokens)
      a.used += tokens - previous
      if (a.used >= a.remaining) request('budget')
    }
  }
}
