import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// A stand-in map that records the layer handlers the component registers, so a
// test can play the pointer over a pin. Pins project to x = lng * 10.
const state = vi.hoisted(() => ({ handlers: [], features: [] }))
vi.mock('maplibre-gl', () => {
  class FakeMap {
    constructor() {
      return new Proxy(this, {
        get: (target, name) => {
          if (name in target) return target[name]
          if (name === 'then') return undefined
          return () => undefined
        },
      })
    }
    on(event, layer, handler) {
      if (event === 'style.load') return layer()
      state.handlers.push({ event, layer: handler ? layer : null, handler: handler ?? layer })
      return undefined
    }
    getLayer(id) { return { id } }
    queryRenderedFeatures() { return state.features }
    project([lng, lat]) { return { x: lng * 10, y: lat * 10 } }
    getContainer() { return { clientWidth: 1000, clientHeight: 800 } }
    getZoom() { return 8.2 }
    getSource() { return { setData: () => {} } }
    getCanvas() { return { style: {} } }
    isStyleLoaded() { return true }
  }
  return { setWorkerUrl: vi.fn(), Map: FakeMap, NavigationControl: vi.fn(), Popup: vi.fn() }
})
vi.mock('maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url', () => ({ default: 'worker.js' }))

import CaseMap from './CaseMap'

const EMPTY = { type: 'FeatureCollection', features: [] }
const pin = (caseId, lng) => ({
  id: caseId,
  layer: { id: 'cases-dot' },
  geometry: { type: 'Point', coordinates: [lng, 10] },
  properties: { case_id: caseId, evidence_tier: 'T2' },
})
const fire = (event, layer, payload) => act(() => {
  state.handlers.filter((h) => h.event === event && h.layer === layer).forEach((h) => h.handler(payload))
})
const resolveRecord = (props) => ({ ...props, witness: { class: `Witness of ${props.case_id}`, private_note: 'PRIVATE-NESTED' }, internal_case: 'PRIVATE-TOP' })

beforeEach(() => {
  state.handlers = []
  state.features = []
})
afterEach(() => vi.useRealTimers())

describe('CaseMap pin panel', () => {
  it('previews a hovered pin at once, on the side with fewer pins, with selected fields', () => {
    state.features = [pin('PRUAP-0001', 80), pin('PRUAP-0002', 90)]
    render(<CaseMap geojson={EMPTY} onSelect={() => {}} resolveRecord={resolveRecord} />)

    fire('mousemove', 'cases-dot', { point: { x: 800, y: 100 } })

    const panel = screen.getByRole('complementary', { name: 'PRUAP-0001' })
    expect(panel).toHaveAttribute('data-side', 'left')
    expect(panel).toHaveAttribute('data-mode', 'preview')
    fireEvent.click(within(panel).getByRole('checkbox', { name: 'Raw JSON' }))
    const raw = within(panel).getByRole('region', { name: 'Raw JSON' }).querySelector('pre').textContent
    expect(raw).toContain('Witness of PRUAP-0001')
    expect(raw).not.toMatch(/PRIVATE-NESTED|PRIVATE-TOP|private_note|internal_case/)
    expect(within(panel).getByText('1 / 2')).toBeInTheDocument()
  })

  it('opens the case the preview was stepped to when the pin is clicked', () => {
    state.features = [pin('PRUAP-0001', 80), pin('PRUAP-0002', 80)]
    const onSelect = vi.fn()
    render(<CaseMap geojson={EMPTY} onSelect={onSelect} resolveRecord={resolveRecord} />)

    fire('mousemove', 'cases-dot', { point: { x: 800, y: 100 } })
    fireEvent.click(screen.getByLabelText('Next location'))
    fire('click', 'cases-dot', { point: { x: 800, y: 100 }, features: state.features })

    expect(onSelect).toHaveBeenCalledWith(expect.objectContaining({ case_id: 'PRUAP-0002', witness: expect.objectContaining({ class: 'Witness of PRUAP-0002' }) }))
    expect(screen.queryByRole('complementary')).not.toBeInTheDocument()
  })

  it('opens the case detail from the preview button', () => {
    state.features = [pin('PRUAP-0003', 20)]
    const onSelect = vi.fn()
    render(<CaseMap geojson={EMPTY} onSelect={onSelect} />)

    fire('mousemove', 'cases-dot', { point: { x: 200, y: 100 } })
    fireEvent.click(screen.getByRole('button', { name: 'Open full panel' }))

    expect(onSelect).toHaveBeenCalledWith(expect.objectContaining({ case_id: 'PRUAP-0003' }))
  })

  it('lets the preview go once the pointer leaves the pin, but not while it is on the panel', () => {
    vi.useFakeTimers()
    state.features = [pin('PRUAP-0004', 20)]
    render(<CaseMap geojson={EMPTY} onSelect={() => {}} />)

    fire('mousemove', 'cases-dot', { point: { x: 200, y: 100 } })
    fire('mouseleave', 'cases-dot', {})
    fireEvent.mouseEnter(screen.getByRole('complementary'))
    act(() => vi.advanceTimersByTime(2000))
    expect(screen.getByRole('complementary')).toBeInTheDocument()

    fireEvent.mouseLeave(screen.getByRole('complementary'))
    act(() => vi.advanceTimersByTime(2000))
    expect(screen.queryByRole('complementary')).not.toBeInTheDocument()
  })

  it('shows no panel while the map is hidden', () => {
    state.features = [pin('PRUAP-0005', 20)]
    const { rerender } = render(<CaseMap geojson={EMPTY} onSelect={() => {}} />)
    fire('mousemove', 'cases-dot', { point: { x: 200, y: 100 } })
    expect(screen.getByRole('complementary')).toBeInTheDocument()

    rerender(<CaseMap geojson={EMPTY} onSelect={() => {}} active={false} />)
    expect(screen.queryByRole('complementary')).not.toBeInTheDocument()
  })
})
