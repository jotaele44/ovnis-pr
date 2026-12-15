import { act, fireEvent, render, renderHook, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it } from 'vitest'
// The overlay components come from the shared package. These checks stay here so
// a new pin that changes what this dashboard relies on fails in this repository.
import {
  FederationOverlayPanel as OverlayPanel,
  FederationOverlayToggle as OverlayToggle,
  federationOverlayPanelId as overlayPanelId,
  useFederationOverlayLayout as useOverlayLayout,
} from '@pr-federation/react'

function Harness() {
  const panels = useOverlayLayout('test:panels', ['cases'], { defaultOpen: ['cases'] })
  return (
    <>
      <OverlayToggle id="cases" label="Case list" open={panels.isOpen('cases')} onToggle={() => panels.toggle('cases')} />
      <OverlayPanel id="cases" title="Cases" closeLabel="Close Cases" open={panels.isOpen('cases')} onClose={() => panels.close('cases')}>
        <input aria-label="Search" />
      </OverlayPanel>
    </>
  )
}

describe('overlay panels', () => {
  beforeEach(() => localStorage.clear())

  it('opens the default panels and remembers what the reader closed', () => {
    const first = renderHook(() => useOverlayLayout('test:panels', ['cases'], { defaultOpen: ['cases'] }))
    expect(first.result.current.isOpen('cases')).toBe(true)
    act(() => first.result.current.close('cases'))
    expect(JSON.parse(localStorage.getItem('test:panels'))).toEqual([])
    const second = renderHook(() => useOverlayLayout('test:panels', ['cases'], { defaultOpen: ['cases'] }))
    expect(second.result.current.isOpen('cases')).toBe(false)
  })

  it('ignores a stored panel id that no longer exists, and an unreadable value', () => {
    localStorage.setItem('test:panels', JSON.stringify(['gone']))
    expect(renderHook(() => useOverlayLayout('test:panels', ['cases'])).result.current.isOpen('gone')).toBe(false)
    localStorage.setItem('test:panels', '{not json')
    expect(renderHook(() => useOverlayLayout('test:panels', ['cases'], { defaultOpen: ['cases'] })).result.current.isOpen('cases')).toBe(true)
  })

  it('keeps a closed panel mounted but hidden and inert, and returns focus to its toggle', () => {
    render(<Harness />)
    const toggle = screen.getByRole('button', { name: 'Case list' })
    const panel = document.getElementById(overlayPanelId('cases'))
    expect(toggle.getAttribute('aria-pressed')).toBe('true')
    expect(toggle.getAttribute('aria-controls')).toBe(panel.id)
    expect(panel.hidden).toBe(false)

    fireEvent.click(screen.getByRole('button', { name: 'Close Cases' }))
    expect(panel.hidden).toBe(true)
    expect(panel.hasAttribute('inert')).toBe(true)
    expect(panel.querySelector('input')).not.toBeNull()
    expect(document.activeElement).toBe(toggle)
    expect(toggle.getAttribute('aria-pressed')).toBe('false')

    fireEvent.click(toggle)
    expect(panel.hidden).toBe(false)
    expect(panel.hasAttribute('inert')).toBe(false)
  })
})
