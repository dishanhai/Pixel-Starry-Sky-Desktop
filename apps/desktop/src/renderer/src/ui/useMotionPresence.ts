import { useLayoutEffect, useState } from 'react'
import { cssDuration, motionEnabled } from './motion'

/** Hold a closing view only long enough to draw its exit. Reopening cancels removal. */
export function useMotionPresence(open: boolean): boolean {
  const [retained, setRetained] = useState(open)
  useLayoutEffect(() => {
    if (open || !motionEnabled()) {
      setRetained(open)
      return
    }
    if (!retained) return
    const timer = window.setTimeout(() => setRetained(false), cssDuration('--dur-collapse', 170))
    return () => window.clearTimeout(timer)
  }, [open, retained])
  return open || retained
}
