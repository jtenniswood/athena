import { useSyncExternalStore } from 'react'

// Reuse the same live query for snapshots and subscriptions. Create it lazily
// so importing the browser adapters does not require a mounted window.
function viewportQuery(query: string) {
  let media: MediaQueryList | undefined
  const read = () => media ??= window.matchMedia(query)
  const matches = () => read().matches
  const subscribe = (change: () => void) => {
    const list = read()
    list.addEventListener('change', change)
    return () => list.removeEventListener('change', change)
  }
  return { matches, subscribe }
}

// Short landscape phones still need compact controls. Taller touch tablets
// keep split navigation, and fullscreen settings need extra width for two panes.
const landscapePhone = '(pointer: coarse) and (max-height: 27rem)'
const compact = viewportQuery(`(width < 48rem), ${landscapePhone}`)
const compactSettings = viewportQuery(`(width < 56rem), ${landscapePhone}`)
const mobile = viewportQuery(`(pointer: coarse) and (width < 48rem), ${landscapePhone}`)

export function useCompactBrowser(breakpoint: '48rem' | '56rem' = '48rem') {
  const query = breakpoint === '56rem' ? compactSettings : compact
  return useSyncExternalStore(query.subscribe, query.matches, () => false)
}

/** Only touch-first compact windows use sheets and mobile interactions. */
export const isMobileBrowser = mobile.matches

export function useMobileBrowser() {
  return useSyncExternalStore(mobile.subscribe, mobile.matches, () => false)
}
