import { useLayoutEffect, useRef } from 'react'
import { motionEnabled } from './motion'

/** Flash a stable status element only when its semantic value actually changes. */
export function useStatusFlash(value: string | number | boolean) {
  const target = useRef<HTMLSpanElement>(null)
  const previous = useRef(value)
  useLayoutEffect(() => {
    if (Object.is(previous.current, value)) return
    previous.current = value
    const element = target.current
    if (!element || !motionEnabled() || typeof element.animate !== 'function') return
    const animation = element.animate([{ opacity: 0.55 }, { opacity: 1 }], { duration: 160, easing: 'ease-out' })
    return () => animation.cancel()
  }, [value])
  return target
}
