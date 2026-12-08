import { useSyncExternalStore } from 'react'
import { getPaneState, usePaneState } from '@/features/panes/store'
import { focusedTab, isFileTab, isNewTab } from '@/features/panes/tree'

const opened = new Set<string>()
const listeners = new Set<() => void>()

function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

function activeConversation(tab: string | null): string | null {
  return tab && !isFileTab(tab) && !isNewTab(tab) ? tab : null
}

export function useFocusedConversation(): string | null {
  return usePaneState(s => activeConversation(focusedTab(s.layout)))
}

export function useConversationInfoOpen(sessionId: string | null): boolean {
  return useSyncExternalStore(subscribe, () => !!sessionId && opened.has(sessionId))
}

export function setConversationInfoOpen(sessionId: string, open: boolean): void {
  if (open === opened.has(sessionId)) return
  if (open) opened.add(sessionId)
  else opened.delete(sessionId)
  listeners.forEach(listener => listener())
}

export function openFocusedConversationInfo(): void {
  const sessionId = activeConversation(focusedTab(getPaneState().layout))
  if (sessionId) setConversationInfoOpen(sessionId, true)
}
