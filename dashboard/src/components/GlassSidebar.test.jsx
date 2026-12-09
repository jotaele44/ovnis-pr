import React from 'react'
import { beforeEach, describe, it, expect, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { axe } from 'vitest-axe'

import GlassSidebar from '@/components/GlassSidebar'
import { SIDEBAR_KEY } from '@/hooks/useGlassSidebar'
import { setLocale } from '@/lib/locale'

beforeEach(() => {
  setLocale('en')
  window.localStorage.clear()
})

const sidebar = (over = {}) => ({
  open: true,
  mobile: false,
  instant: false,
  opacity: 0.72,
  swipe: {},
  closeRef: { current: null },
  setOpen: vi.fn(),
  closeOnMobile: vi.fn(),
  setOpacity: vi.fn(),
  resetOpacity: vi.fn(),
  ...over,
})

const renderPanel = (props = {}) =>
  render(<GlassSidebar sidebar={sidebar()} id="app-sidebar" view="cases" onChange={() => {}} {...props} />)

describe('GlassSidebar', () => {
  it('offers the existing views, marks the current one and reports a choice', async () => {
    const user = userEvent.setup()
    const seen = []
    const closeOnMobile = vi.fn()
    renderPanel({ onChange: (v) => seen.push(v), sidebar: sidebar({ closeOnMobile }) })
    expect(screen.getByRole('button', { name: 'Cases' })).toHaveAttribute('aria-current', 'page')
    expect(document.querySelectorAll('[aria-current="page"]')).toHaveLength(1)
    await user.click(screen.getByRole('button', { name: 'Candidates' }))
    expect(seen).toEqual(['candidates'])
    expect(closeOnMobile).toHaveBeenCalled()
  })

  it('lists Map only in the phone shell, where the map is its own view', () => {
    const { rerender } = renderPanel()
    expect(screen.queryByRole('button', { name: 'Map' })).toBeNull()
    rerender(<GlassSidebar sidebar={sidebar()} id="app-sidebar" view="cases" onChange={() => {}} shellMobile />)
    expect(screen.getByRole('button', { name: 'Map' })).toBeTruthy()
  })

  it('is hidden from assistive tech and inert when closed', () => {
    const { container } = renderPanel({ sidebar: sidebar({ open: false }) })
    const aside = container.querySelector('aside')
    expect(aside).toHaveAttribute('aria-hidden', 'true')
    expect(aside).toHaveAttribute('inert')
    expect(aside).toHaveAttribute('data-open', 'false')
  })

  it('shows a close button only as a phone overlay', () => {
    const { rerender } = renderPanel()
    expect(screen.queryByRole('button', { name: 'Close navigation' })).toBeNull()
    rerender(<GlassSidebar sidebar={sidebar({ mobile: true })} id="app-sidebar" view="cases" onChange={() => {}} />)
    expect(screen.getByRole('button', { name: 'Close navigation' })).toBeTruthy()
  })

  it('adjusts and resets opacity from the settings pill', async () => {
    const user = userEvent.setup()
    const s = sidebar()
    renderPanel({ sidebar: s })
    await user.click(screen.getByRole('button', { name: 'Sidebar settings' }))
    expect(screen.getByLabelText('Sidebar opacity')).toHaveAttribute('aria-valuetext', '72%')
    await user.click(screen.getByRole('button', { name: 'Reset' }))
    expect(s.resetOpacity).toHaveBeenCalled()
  })

  it('translates its labels', () => {
    setLocale('es')
    renderPanel()
    expect(screen.getByRole('button', { name: 'Casos' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Ajustes de la barra lateral' })).toBeTruthy()
  })

  it('persists under fd-sidebar:ovnis-pr', () => {
    expect(SIDEBAR_KEY).toBe('fd-sidebar:ovnis-pr')
  })

  it('has no axe violations when open', async () => {
    const { container } = renderPanel()
    expect((await axe(container, { rules: { 'color-contrast': { enabled: false } } })).violations).toEqual([])
  })
})
