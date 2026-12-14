import { useCallback, useEffect, useMemo, useState } from 'react'

function read(storageKey, ids, defaultOpen) {
  try {
    const parsed = JSON.parse(globalThis.localStorage?.getItem(storageKey) || 'null')
    if (Array.isArray(parsed)) return parsed.filter((id) => ids.includes(id))
  } catch {
    // Unreadable preference: fall back to the default.
  }
  return defaultOpen.filter((id) => ids.includes(id))
}

// Open/closed state for the panels that float over the map (thehub-pr
// FEDERATION_GUI_STANDARD.md section 4.1). The set of open panels is remembered
// per `storageKey`, so a panel the reader closed stays closed on the next visit.
export function useOverlayLayout(storageKey, ids, { defaultOpen = [] } = {}) {
  const [open, setOpen] = useState(() => read(storageKey, ids, defaultOpen))

  useEffect(() => {
    try {
      globalThis.localStorage?.setItem(storageKey, JSON.stringify(open))
    } catch {
      // Storage unavailable: the state still works for this visit.
    }
  }, [storageKey, open])

  const isOpen = useCallback((id) => open.includes(id), [open])
  const close = useCallback((id) => setOpen((current) => current.filter((entry) => entry !== id)), [])
  const toggle = useCallback(
    (id) => setOpen((current) => (current.includes(id) ? current.filter((entry) => entry !== id) : [...current, id])),
    [],
  )

  return useMemo(() => ({ isOpen, toggle, close }), [isOpen, toggle, close])
}
