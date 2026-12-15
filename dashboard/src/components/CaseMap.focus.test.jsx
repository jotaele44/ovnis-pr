import { act, render } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

// A stand-in map that records camera moves. Every other MapLibre call the
// component makes is accepted and ignored; `style.load` fires at once so the
// component reaches its ready state.
const calls = vi.hoisted(() => ({ easeTo: [], resize: 0, created: 0, removed: 0 }))
vi.mock('maplibre-gl', () => {
  class FakeMap {
    constructor() {
      calls.created += 1
      return new Proxy(this, {
        get: (target, name) => {
          if (name in target) return target[name]
          if (name === 'then') return undefined
          return () => undefined
        },
      })
    }
    on(event, layerOrHandler) { if (event === 'style.load') layerOrHandler() }
    getZoom() { return 8.2 }
    getSource() { return { setData: () => {} } }
    getCanvas() { return { style: {} } }
    isStyleLoaded() { return true }
    // Only moves to a place count: the terrain toggle also eases the pitch.
    easeTo(options) { if (options.center) calls.easeTo.push(options) }
    resize() { calls.resize += 1 }
    remove() { calls.removed += 1 }
  }
  return { setWorkerUrl: vi.fn(), Map: FakeMap, NavigationControl: vi.fn(), Popup: vi.fn() }
})
vi.mock('maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url', () => ({ default: 'worker.js' }))

import { FEDERATION_NO_INSETS as NO_INSETS, federationInsetOffset as insetOffset } from '@pr-federation/react'
import CaseMap, { caseCenter } from './CaseMap'

const EMPTY = { type: 'FeatureCollection', features: [] }
const mapped = { case_id: 'PRUAP-0003', location: { lat: 18.01, lon: -66.61 } }
const unmapped = { case_id: 'PRUAP-0002', location: { string: 'Western Puerto Rico' } }
const insets = { top: 54, right: 464, bottom: 0, left: 312 }
const frame = () => act(() => new Promise((resolve) => requestAnimationFrame(() => resolve())))

describe('map insets', () => {
  it('turn into a camera offset toward the uncovered part of the window', () => {
    expect(insetOffset(NO_INSETS)).toEqual([0, 0])
    expect(insetOffset(insets)).toEqual([-76, 27])
    expect(insetOffset({ top: 0, right: 0, bottom: 56, left: 0 })).toEqual([0, -28])
  })

  it('give a centre only for a case that has coordinates', () => {
    expect(caseCenter(mapped)).toEqual([-66.61, 18.01])
    expect(caseCenter(unmapped)).toBeNull()
    expect(caseCenter({ case_id: 'x', location: { lat: null, lon: null } })).toBeNull()
    expect(caseCenter(null)).toBeNull()
  })
})

describe('CaseMap as a backdrop', () => {
  beforeEach(() => {
    calls.easeTo.length = 0
    calls.resize = 0
    calls.created = 0
    calls.removed = 0
  })

  it('publishes the insets as CSS variables instead of resizing the map', () => {
    const { container } = render(<CaseMap geojson={EMPTY} insets={insets} />)
    const root = container.querySelector('.ovnis-map')
    expect(root.style.getPropertyValue('--map-inset-top')).toBe('54px')
    expect(root.style.getPropertyValue('--map-inset-right')).toBe('464px')
    expect(root.style.getPropertyValue('--map-inset-left')).toBe('312px')
    expect(root.className).toContain('h-full')
    expect(root.className).toContain('w-full')
  })

  it('eases to a selected case inside the free area, using the insets current at that frame', async () => {
    const { rerender } = render(<CaseMap geojson={EMPTY} insets={NO_INSETS} />)
    // The case record opens with the selection and widens the right inset.
    rerender(<CaseMap geojson={EMPTY} insets={insets} focus={mapped} />)
    await frame()
    expect(calls.easeTo).toHaveLength(1)
    expect(calls.easeTo[0]).toMatchObject({ center: [-66.61, 18.01], zoom: 11, offset: [-76, 27] })
  })

  it('leaves the camera alone for a case without coordinates, and when only the insets change', async () => {
    const { rerender } = render(<CaseMap geojson={EMPTY} insets={NO_INSETS} focus={unmapped} />)
    await frame()
    expect(calls.easeTo).toHaveLength(0)
    rerender(<CaseMap geojson={EMPTY} insets={NO_INSETS} focus={mapped} />)
    await frame()
    expect(calls.easeTo).toHaveLength(1)
    rerender(<CaseMap geojson={EMPTY} insets={insets} focus={mapped} />)
    await frame()
    expect(calls.easeTo).toHaveLength(1)
  })

  it('keeps one map while hidden and re-measures it when shown again', () => {
    const { rerender } = render(<CaseMap geojson={EMPTY} active />)
    const before = calls.resize
    rerender(<CaseMap geojson={EMPTY} active={false} />)
    expect(calls.resize).toBe(before)
    rerender(<CaseMap geojson={EMPTY} active />)
    expect(calls.resize).toBe(before + 1)
    expect(calls.created).toBe(1)
    expect(calls.removed).toBe(0)
  })
})
