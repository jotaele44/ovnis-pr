import { afterEach, describe, expect, it, vi } from 'vitest'
import { ALLOWED, makeDesktopPreferences } from '@/lib/desktopPreferences'
import { LOCALES } from '@/lib/locale'

// A stand-in for the file behind the desktop bridge: it outlives a store, the
// way the real file outlives a launch.
function fakeFile(initial = {}) {
  const file = { ...initial }
  const writes = []
  return {
    file,
    writes,
    adapter: {
      read: async () => ({ ...file }),
      write: async (field, value) => {
        writes.push([field, value])
        file[field] = value
      },
    },
  }
}

describe('desktop preferences store', () => {
  it('offers exactly the languages the dashboard has', () => {
    expect(ALLOWED.locale).toEqual(LOCALES)
  })

  it('starts with nothing set and changes nothing until a bridge connects', async () => {
    const store = makeDesktopPreferences()
    expect(store.get()).toEqual({ locale: null })
    expect(await store.commit('locale', 'es')).toBe(true)
    expect(store.get().locale).toBe('es')
  })

  it('a choice written in one launch is read back in the next', async () => {
    const disk = fakeFile()
    const first = makeDesktopPreferences()
    await first.connect(disk.adapter)
    expect(await first.commit('locale', 'es')).toBe(true)
    expect(disk.file).toEqual({ locale: 'es' })

    const second = makeDesktopPreferences()
    const seen = vi.fn()
    second.subscribe(seen)
    await second.connect(disk.adapter)
    expect(second.get().locale).toBe('es')
    expect(seen).toHaveBeenCalled()
  })

  it('a choice made before the bridge is ready is saved once it connects', async () => {
    const disk = fakeFile({ locale: 'en' })
    const store = makeDesktopPreferences()
    await store.commit('locale', 'es')
    await store.connect(disk.adapter)
    expect(store.get().locale).toBe('es')
    expect(disk.file.locale).toBe('es')
  })

  it('a choice made while the first read is in flight wins over the stored one', async () => {
    const disk = fakeFile()
    let finishRead
    const adapter = { ...disk.adapter, read: () => new Promise((resolve) => { finishRead = resolve }) }
    const store = makeDesktopPreferences()
    const opening = store.connect(adapter)
    const saving = store.commit('locale', 'es')
    finishRead({ locale: 'en' })
    await opening
    expect(await saving).toBe(true)
    expect(store.get().locale).toBe('es')
    expect(disk.file.locale).toBe('es')
  })

  it('refuses unknown fields and values without touching the file', async () => {
    const disk = fakeFile({ locale: 'en' })
    const store = makeDesktopPreferences()
    await store.connect(disk.adapter)
    for (const [field, value] of [['locale', 'fr'], ['locale', null], ['route', '/x'], ['__proto__', 'en']]) {
      expect(await store.commit(field, value), `${field}=${value}`).toBe(false)
    }
    expect(store.get()).toEqual({ locale: 'en' })
    expect(disk.writes).toEqual([])
  })

  it('reads anything unexpected from the bridge as "not set"', async () => {
    for (const stored of [null, 'es', [], { locale: 'fr' }, { locale: { toString: () => 'es' } }]) {
      const store = makeDesktopPreferences()
      await store.connect({ read: async () => stored, write: async () => {} })
      expect(store.get(), JSON.stringify(stored)).toEqual({ locale: null })
    }
  })

  it('reports a refused write, and keeps the choice for this session', async () => {
    const store = makeDesktopPreferences()
    await store.connect({ read: async () => ({}), write: async () => { throw new Error('refused') } })
    expect(await store.commit('locale', 'es')).toBe(false)
    expect(store.get().locale).toBe('es')
  })

  it('can connect again after a failed first read', async () => {
    const disk = fakeFile({ locale: 'es' })
    const store = makeDesktopPreferences()
    await expect(store.connect({ read: async () => { throw new Error('not ready') }, write: async () => {} })).rejects.toThrow('not ready')
    await store.connect(disk.adapter)
    expect(store.get().locale).toBe('es')
  })
})

describe('language in the desktop app', () => {
  afterEach(() => {
    delete window.pywebview
    vi.resetModules()
  })

  // Each launch is a new origin: browser storage is empty and only the bridge
  // remembers. `vi.resetModules()` gives each test that fresh page.
  async function launch(api) {
    vi.resetModules()
    window.localStorage.clear()
    if (api) window.pywebview = { api }
    const locale = await import('@/lib/locale')
    await vi.waitFor(() => api && expect(api.read_ovnis_preferences).toHaveBeenCalled())
    return locale
  }

  it('restores the stored language and saves a new choice through the bridge', async () => {
    const api = {
      read_ovnis_preferences: vi.fn(async () => ({ locale: 'es' })),
      save_ovnis_preference: vi.fn(async () => ({})),
    }
    const { getLocale, setLocale } = await launch(api)
    await vi.waitFor(() => expect(getLocale()).toBe('es'))

    setLocale('en')
    expect(getLocale()).toBe('en')
    await vi.waitFor(() => expect(api.save_ovnis_preference).toHaveBeenCalledWith('locale', 'en'))
  })

  it('connects when the bridge appears after the page has loaded', async () => {
    const { getLocale } = await launch(null)
    expect(getLocale()).toBe('en')
    window.pywebview = { api: { read_ovnis_preferences: async () => ({ locale: 'es' }), save_ovnis_preference: async () => ({}) } }
    window.dispatchEvent(new Event('pywebviewready'))
    await vi.waitFor(() => expect(getLocale()).toBe('es'))
  })

  it('leaves the language alone when the window has no preference calls', async () => {
    // A desktop runtime older than the one desktop/launch.py extends.
    const { getLocale, setLocale } = await launch(null)
    window.pywebview = { api: { open_setup: () => {} } }
    window.dispatchEvent(new Event('pywebviewready'))
    setLocale('es')
    expect(getLocale()).toBe('es')
    expect(window.localStorage.getItem('ovnis.locale')).toBe('es')
  })
})
