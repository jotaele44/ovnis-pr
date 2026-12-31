// Preferences that outlive a restart of the desktop app.
//
// localStorage is scoped to an origin, and the desktop app serves this dashboard
// from 127.0.0.1 on a port it picks at each launch: every launch is a new origin
// with empty storage, so a choice kept only there (lib/prefs.js) is forgotten.
// The desktop window therefore offers two bridge calls (desktop/launch.py) that
// keep the same choice in a file on disk. In a browser, on a phone, and on a
// desktop runtime without those calls, this store never connects and changes
// nothing: lib/prefs.js stays the only storage, exactly as before.

// Must stay in step with ALLOWED in desktop/workspace_preferences.py.
export const ALLOWED = { locale: ['en', 'es'] }
const FIELDS = Object.keys(ALLOWED)

// Checked against the field list, not `ALLOWED[field]`: '__proto__' is not a field.
const allowed = (field, value) => FIELDS.includes(field) && ALLOWED[field].includes(value)
// Whatever the bridge returns is untrusted input: keep known fields with known
// values, and read everything else as "not set".
const normalize = (raw) =>
  Object.fromEntries(FIELDS.map((field) => [field, allowed(field, raw?.[field]) ? raw[field] : null]))

export function makeDesktopPreferences() {
  let state = normalize(null)
  let adapter = null
  let queue = Promise.resolve()
  // Fields changed here that the file has not been told about yet. A value the
  // user just picked must win over the (older) one a slow first read returns.
  const unsaved = new Set()
  const listeners = new Set()
  const publish = (next) => {
    state = next
    listeners.forEach((listener) => listener())
  }

  // `native` is { read(): Promise<object>, write(field, value): Promise }.
  // Resolves once the stored values are loaded; rejects if they could not be,
  // in which case a later connect() may try again.
  function connect(native) {
    if (adapter) return queue
    adapter = native
    const opening = (async () => {
      const stored = normalize(await native.read())
      publish(Object.fromEntries(FIELDS.map((f) => [f, unsaved.has(f) ? state[f] : stored[f]])))
      for (const field of [...unsaved]) {
        await native.write(field, state[field])
        unsaved.delete(field)
      }
    })()
    queue = opening.catch(() => {
      if (adapter === native) adapter = null
    })
    return opening
  }

  // Resolves true when the value was accepted (and, when connected, stored);
  // false when it is not an allowed value or the bridge refused the write.
  function commit(field, value) {
    if (!allowed(field, value)) return Promise.resolve(false)
    unsaved.add(field)
    publish({ ...state, [field]: value })
    if (!adapter) return Promise.resolve(true)
    const native = adapter
    // Writes go one at a time, in the order they were made.
    const sending = queue.then(async () => {
      await native.write(field, value)
      if (state[field] === value) unsaved.delete(field)
    })
    queue = sending.catch(() => {})
    return sending.then(() => true, () => false)
  }

  return {
    get: () => state,
    subscribe: (listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    connect,
    commit,
  }
}

export const desktopPreferences = makeDesktopPreferences()

function connectDesktopBridge() {
  const api = window.pywebview?.api
  if (typeof api?.read_ovnis_preferences !== 'function' || typeof api?.save_ovnis_preference !== 'function') return
  desktopPreferences
    .connect({
      read: () => api.read_ovnis_preferences(),
      write: (field, value) => api.save_ovnis_preference(field, value),
    })
    .catch(() => {
      /* the bridge refused or failed: browser storage still holds the choice */
    })
}

if (typeof window !== 'undefined') {
  // pywebview injects `window.pywebview` after the page starts loading and
  // announces it with this event; it may also already be there.
  window.addEventListener('pywebviewready', connectDesktopBridge)
  connectDesktopBridge()
}
