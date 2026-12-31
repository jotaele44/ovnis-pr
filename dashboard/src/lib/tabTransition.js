// A short slide when moving between the header tabs, so the new view arrives
// from the side its tab is on. Decoration only: the view changes whether or not
// anything animates, and nothing animates for someone who asked for less motion.

// Left to right, as the tabs appear. The map views are not tabs and never slide.
export const TAB_ORDER = ['cases', 'stats', 'candidates', 'activity']

// 'forward' when `to` is a tab to the right of `from`, 'back' when to the left,
// null when the move is not between two different tabs.
export function slideDirection(from, to) {
  const a = TAB_ORDER.indexOf(from)
  const b = TAB_ORDER.indexOf(to)
  if (a < 0 || b < 0 || a === b) return null
  return b > a ? 'forward' : 'back'
}

export function createTabTransition(doc = globalThis.document, win = globalThis.window) {
  let latest = 0
  let running = null

  // Returns true when it has taken the change over and will call `apply` inside
  // a view transition; false when the caller should apply the change itself
  // (not a tab-to-tab move, reduced motion, or a browser without the API).
  return function slideTabs(from, to, apply) {
    const direction = slideDirection(from, to)
    if (!direction || typeof doc?.startViewTransition !== 'function') return false
    if (win?.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches) return false

    const id = ++latest
    const root = doc.documentElement
    // A second click before the first slide ends: finish that one at once.
    running?.skipTransition?.()
    // tab-transitions.css keys the slide, and which way it goes, off this.
    root.dataset.tabSlide = direction
    const transition = doc.startViewTransition(() => apply())
    running = transition
    const done = () => {
      if (id !== latest) return
      running = null
      delete root.dataset.tabSlide
    }
    // `finished` rejects when the DOM update throws; `ready` when the animation
    // could not start. Neither may leave the attribute behind.
    Promise.resolve(transition.finished).then(done, done)
    Promise.resolve(transition.ready).catch(() => {})
    return true
  }
}

export const slideTabs = createTabTransition()
