import React from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { configure, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'

import Dashboard from '@/pages/Dashboard'
import { setLocale } from '@/lib/locale'

// The map needs WebGL, which jsdom does not have; these tests are about the tabs.
vi.mock('@/components/CaseMap', () => ({ default: () => <div>map</div> }))
vi.mock('@/lib/api', () => ({
  getHealth: vi.fn(async () => ({ status: 'ok', master: 0, mapped: 0, unmapped: 0 })),
  getGeojson: vi.fn(async () => ({ type: 'FeatureCollection', features: [] })),
  getStats: vi.fn(async () => ({})),
  getCandidates: vi.fn(async () => []),
  getCases: vi.fn(async () => []),
}))

// These render the whole shell; on a loaded runner that can pass the defaults.
vi.setConfig({ testTimeout: 20_000 })
configure({ asyncUtilTimeout: 10_000 })

const realMatchMedia = window.matchMedia
// Desktop width, as in src/test/setup.js, but with the reduced-motion setting on.
const preferReducedMotion = () => {
  window.matchMedia = (query) => ({
    matches: query.includes('prefers-reduced-motion'),
    media: query,
    addEventListener() {},
    removeEventListener() {},
  })
}

// jsdom has no view transitions. This stand-in records what the page looked
// like when one was asked for, then lets the DOM update run, as a browser does.
let slides
beforeEach(() => {
  setLocale('en')
  slides = []
  document.startViewTransition = vi.fn((update) => {
    slides.push(document.documentElement.dataset.tabSlide)
    update()
    return { finished: Promise.resolve(), ready: Promise.resolve(), skipTransition() {} }
  })
})
afterEach(() => {
  delete document.startViewTransition
  delete document.documentElement.dataset.tabSlide
  window.matchMedia = realMatchMedia
})

const renderDashboard = () =>
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <Dashboard />
    </QueryClientProvider>,
  )
const tab = (name) => screen.getByRole('tab', { name })

describe('Dashboard — moving between tabs', () => {
  it('slides forward to a tab on the right and back to one on the left', async () => {
    const user = userEvent.setup()
    renderDashboard()
    await user.click(tab('Statistics'))
    expect(tab('Statistics')).toHaveAttribute('aria-selected', 'true')
    await user.click(tab('Cases'))
    expect(tab('Cases')).toHaveAttribute('aria-selected', 'true')
    expect(slides).toEqual(['forward', 'back'])
  })

  it('changes tab at once, with no transition, when the user prefers reduced motion', async () => {
    preferReducedMotion()
    const user = userEvent.setup()
    renderDashboard()
    await user.click(tab('Statistics'))
    expect(tab('Statistics')).toHaveAttribute('aria-selected', 'true')
    expect(document.startViewTransition).not.toHaveBeenCalled()
    expect(document.documentElement.dataset.tabSlide).toBeUndefined()
  })

  it('still changes tab in a browser without view transitions', async () => {
    delete document.startViewTransition
    const user = userEvent.setup()
    renderDashboard()
    await user.click(tab('Candidates'))
    expect(tab('Candidates')).toHaveAttribute('aria-selected', 'true')
  })
})
