import { backgroundAgents, type SessionSnapshot } from '@pixelsky/protocol'

/** Same native background signals used by the engine before releasing an idle runtime. */
export function hasNativeWork(s: SessionSnapshot): boolean {
  return (
    s.state !== 'idle' ||
    !!s.turnId ||
    !!s.queue.length ||
    !!s.pending.length ||
    !!s.background ||
    s.tasks.length > 0 ||
    backgroundAgents(s.subagents, s.tasks).length > 0
  )
}
