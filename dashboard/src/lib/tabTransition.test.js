import { describe, expect, it, vi } from 'vitest'
import { TAB_ORDER, createTabTransition, slideDirection } from '@/lib/tabTransition'

// A document whose view transitions the test finishes by hand.
function fakeDocument({ reducedMotion = false, supported = true } = {}) {
  const transitions = []
  const doc = { documentElement: { dataset: {} } }
  if (supported) {
    doc.startViewTransition = vi.fn((update) => {
      let finish
      let fail
      const finished = new Promise((resolve, reject) => { finish = resolve; fail = reject })
      const transition = { update, finished, ready: Promise.resolve(), finish, fail, skipTransition: vi.fn(() => finish()) }
      transitions.push(transition)
      return transition
    })
  }
  const win = { matchMedia: vi.fn(() => ({ matches: reducedMotion })) }
  return { doc, win, transitions, dataset: doc.documentElement.dataset }
}
const settled = () => new Promise((resolve) => setTimeout(resolve, 0))

describe('slideDirection', () => {
  it('follows the left-to-right order of the tabs', () => {
    expect(TAB_ORDER).toEqual(['cases', 'stats', 'candidates', 'activity'])
    expect(slideDirection('cases', 'stats')).toBe('forward')
    expect(slideDirection('cases', 'activity')).toBe('forward')
    expect(slideDirection('activity', 'candidates')).toBe('back')
  })

  it('is null for the same tab and for anything that is not a tab', () => {
    expect(slideDirection('stats', 'stats')).toBeNull()
    expect(slideDirection('map', 'cases')).toBeNull()
    expect(slideDirection('cases', 'map')).toBeNull()
    expect(slideDirection('cases', undefined)).toBeNull()
  })
})

describe('slideTabs', () => {
  it('applies the change inside a view transition and marks its direction meanwhile', async () => {
    const { doc, win, transitions, dataset } = fakeDocument()
    const apply = vi.fn()
    expect(createTabTransition(doc, win)('cases', 'stats', apply)).toBe(true)
    expect(win.matchMedia).toHaveBeenCalledWith('(prefers-reduced-motion: reduce)')
    expect(dataset.tabSlide).toBe('forward')
    // The browser, not the caller, decides when the DOM changes.
    expect(apply).not.toHaveBeenCalled()
    transitions[0].update()
    expect(apply).toHaveBeenCalledTimes(1)
    transitions[0].finish()
    await settled()
    expect(dataset.tabSlide).toBeUndefined()
  })

  it('does not animate, and leaves the change to the caller, under reduced motion', () => {
    const { doc, win, dataset } = fakeDocument({ reducedMotion: true })
    const apply = vi.fn()
    expect(createTabTransition(doc, win)('cases', 'stats', apply)).toBe(false)
    expect(doc.startViewTransition).not.toHaveBeenCalled()
    expect(apply).not.toHaveBeenCalled()
    expect(dataset.tabSlide).toBeUndefined()
  })

  it('leaves the change to the caller where view transitions do not exist', () => {
    const { doc, win, dataset } = fakeDocument({ supported: false })
    expect(createTabTransition(doc, win)('cases', 'stats', vi.fn())).toBe(false)
    expect(dataset.tabSlide).toBeUndefined()
    expect(createTabTransition(undefined, undefined)('cases', 'stats', vi.fn())).toBe(false)
  })

  it('leaves moves to or from the map alone', () => {
    const { doc, win } = fakeDocument()
    const slideTabs = createTabTransition(doc, win)
    expect(slideTabs('map', 'stats', vi.fn())).toBe(false)
    expect(slideTabs('stats', 'stats', vi.fn())).toBe(false)
    expect(doc.startViewTransition).not.toHaveBeenCalled()
  })

  it('a second move cuts the first slide short, loses no change, and ends in its own direction', async () => {
    const { doc, win, transitions, dataset } = fakeDocument()
    const slideTabs = createTabTransition(doc, win)
    const seen = []
    slideTabs('cases', 'activity', () => seen.push('activity'))
    slideTabs('activity', 'stats', () => seen.push('stats'))
    expect(transitions[0].skipTransition).toHaveBeenCalled()
    expect(dataset.tabSlide).toBe('back')
    // The first transition ending must not clear the marker the second needs.
    await settled()
    expect(dataset.tabSlide).toBe('back')
    transitions.forEach((transition) => transition.update())
    expect(seen).toEqual(['activity', 'stats'])
    transitions[1].finish()
    await settled()
    expect(dataset.tabSlide).toBeUndefined()
  })

  it('clears the marker when the transition fails', async () => {
    const { doc, win, transitions, dataset } = fakeDocument()
    createTabTransition(doc, win)('stats', 'cases', vi.fn())
    expect(dataset.tabSlide).toBe('back')
    transitions[0].fail(new Error('update threw'))
    await settled()
    expect(dataset.tabSlide).toBeUndefined()
  })
})
