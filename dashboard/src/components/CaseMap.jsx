import { useEffect, useMemo, useRef, useState } from 'react'
import { FEDERATION_NO_INSETS as NO_INSETS, federationInsetOffset as insetOffset } from '@pr-federation/react'
import * as maplibregl from 'maplibre-gl'
import maplibreWorkerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url'
import { useSpatialTools, SpatialToolsPanel } from './SpatialToolsPanel'
import { PinInfoPanel, bindPinHover, featuresAt, featuresToItems, pinPanelSide, usePinPanel } from './pin-info'
import { usePinLabels } from '../lib/pinLabels'
import { projectCasePinRecord } from '../lib/projectCasePinRecord'
import { getMunicipiosCaseDensity } from '../lib/api'

// MapLibre map of OVNIS sighting cases. Renders the release GeoJSON directly
// (Point features colored by evidence tier). Same wrapper pattern as the
// skywatcher template — note the h-full container (not absolute inset-0), since
// maplibre-gl.css sets .maplibregl-map{position:relative} and would otherwise
// override `absolute` and collapse the height to 0.
// maplibre-gl 6 loads its worker from a separate module next to the bundle.
// Without this the build ships no worker, and the request falls through to the
// app's index.html (WebKit reports "Unexpected token '<'"). `?worker&url` hands
// it the self-contained worker chunk Vite's worker pipeline emits.
maplibregl.setWorkerUrl(maplibreWorkerUrl)

// Resolve against the configured base so it works in the normal build
// (served from '/') and the VITE_OFFLINE single-file file:// export (base './').
const MUNICIPIOS_URL = new URL('geo/pr_municipios.geojson', document.baseURI).href

// AWS's free public elevation tile set — no API key, same free-public-tile
// precedent as the OSM raster basemap below.
const TERRAIN_DEM_URL = 'https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png'

// Municipios are added at runtime (style.load) rather than baked into this
// base style, since the case-density choropleth needs `promoteId` + feature-
// state — a plain style-JSON source can't be reconfigured that way later.
const OSM_STYLE = {
  version: 8,
  sources: {
    osm: {
      type: 'raster',
      tiles: ['https://a.tile.openstreetmap.org/{z}/{x}/{y}.png'],
      tileSize: 256,
      attribution: '© OpenStreetMap contributors',
    },
  },
  layers: [
    { id: 'bg', type: 'background', paint: { 'background-color': '#0b1220' } },
    { id: 'osm', type: 'raster', source: 'osm', paint: { 'raster-opacity': 0.85, 'raster-saturation': -0.3 } },
  ],
}

// Case-count choropleth for GET /municipios/case_density. Null-safe: a
// municipio with no density fetched yet (fillMode 'off') keeps the flat wash
// rather than reading as "zero cases".
const NO_DENSITY_FILL = '#101d33'
const DENSITY_FILL_COLOR = [
  'case', ['==', ['feature-state', 'case_count'], null], NO_DENSITY_FILL,
  ['step', ['feature-state', 'case_count'],
    '#1e3a5f',
    1, '#2563eb',
    10, '#818cf8',
    30, '#38bdf8',
  ],
]
const DENSITY_FILL_OPACITY = [
  'case', ['==', ['feature-state', 'case_count'], null], 0.08,
  0.55,
]

function objectValue(value, field) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error(`${field} must be an object`)
  return value
}

function nonNegativeInteger(value, field) {
  if (!Number.isInteger(value) || value < 0) throw new Error(`${field} must be a non-negative integer`)
  return value
}

export function parseCaseDensity(value) {
  const body = objectValue(value, 'density response')
  const rawByGeoid = objectValue(body.by_geoid, 'by_geoid')
  const byGeoid = Object.fromEntries(
    Object.entries(rawByGeoid).map(([geoid, count]) => [geoid, nonNegativeInteger(count, `by_geoid.${geoid}`)]),
  )
  const matchedCount = nonNegativeInteger(body.matched_count, 'matched_count')
  const unmatchedCount = nonNegativeInteger(body.unmatched, 'unmatched')
  const totalCases = nonNegativeInteger(body.total_cases, 'total_cases')
  if (matchedCount !== Object.values(byGeoid).reduce((sum, count) => sum + count, 0)) {
    throw new Error('matched_count does not equal the by_geoid sum')
  }
  if (matchedCount + unmatchedCount !== totalCases) throw new Error('density arithmetic does not close')
  const scope = objectValue(body.scope, 'scope')
  if (scope.identity_effect !== 'NONE') throw new Error('density identity_effect must be NONE')
  return { byGeoid, matchedCount, unmatchedCount, totalCases, scopeState: scope.state ?? 'UNRESOLVED' }
}

const EMPTY = { type: 'FeatureCollection', features: [] }
const PR_CENTER = [-66.4, 18.22]

const TIER_LEGEND = [
  { tier: 'T1', color: '#38bdf8', label: 'T1 · highest confidence' },
  { tier: 'T2', color: '#818cf8', label: 'T2' },
  { tier: 'T3', color: '#a78bfa', label: 'T3' },
  { tier: 'T4', color: '#64748b', label: 'T4 · lowest confidence' },
]
const TIER_COLOR = [
  'match', ['get', 'evidence_tier'],
  ...TIER_LEGEND.flatMap(({ tier, color }) => [tier, color]),
  '#64748b',
]

// date_local is zero-padded but variable-precision (YYYY, YYYY-MM, or
// YYYY-MM-DD — schemas/case_record.schema.json), so a bare string comparison
// against a full YYYY-MM-DD filter bound would wrongly exclude a year-only
// case from any range not starting exactly at that year's boundary. Expand
// each case's own precision to the widest date span it could mean before
// comparing, so imprecise dates are never silently dropped by the filter.
function dateBounds(dateLocal) {
  if (!dateLocal) return null
  if (dateLocal.length === 4) return [`${dateLocal}-01-01`, `${dateLocal}-12-31`]
  if (dateLocal.length === 7) return [`${dateLocal}-01`, `${dateLocal}-31`]
  return [dateLocal, dateLocal]
}

function caseInRange(properties, start, end) {
  if (!start && !end) return true
  const bounds = dateBounds(properties?.date_local)
  if (!bounds) return true // no date on record — an active filter shouldn't hide it
  const [lo, hi] = bounds
  if (start && hi < start) return false
  if (end && lo > end) return false
  return true
}

// The map fills the window and the header, sidebar and panels float over it
// (thehub-pr ADR 0020). `insets` is how much of each edge that chrome covers, in
// CSS pixels. It never resizes the map: it only keeps the map's own controls out
// from under the chrome and shifts camera moves into the part left uncovered.

// [lon, lat] of a case that has coordinates; null for one that does not, so an
// unmapped case never moves the camera.
export function caseCenter(record) {
  const lat = record?.location?.lat
  const lon = record?.location?.lon
  return Number.isFinite(lat) && Number.isFinite(lon) ? [lon, lat] : null
}

const FOCUS_ZOOM = 11

// Hovering a case pin previews it at once; the panel goes on the side of the
// map with fewer pins (clusters included). Clicking opens the case detail.
const PIN_LAYERS = ['cases-dot']
const SIDE_LAYERS = ['cases-dot', 'clusters']
const PIN_RECORD_OPTIONS = { titleKey: 'case_id', subtitleKey: 'date_raw' }

function sameItems(a, b) {
  return a.length === b.length && a.every((item, i) => item.id === b[i].id)
}

export default function CaseMap({
  geojson,
  onSelect,
  insets = NO_INSETS,
  focus = null,
  active = true,
  resolveRecord = null,
  children = null,
}) {
  const containerRef = useRef(null)
  const insetsRef = useRef(insets)
  insetsRef.current = insets
  const mapRef = useRef(null)
  const readyRef = useRef(false)
  const spatialToolActiveRef = useRef(false)
  const onSelectRef = useRef(onSelect)
  const densityGeoidsRef = useRef(new Set())
  onSelectRef.current = onSelect
  const resolveRecordRef = useRef(resolveRecord)
  resolveRecordRef.current = resolveRecord
  const pinPanel = usePinPanel()
  const pinPanelRef = useRef(pinPanel)
  pinPanelRef.current = pinPanel
  const pinLabels = usePinLabels()
  const closePinPanel = pinPanel.close
  const [showHeatmap, setShowHeatmap] = useState(false)
  const [dateStart, setDateStart] = useState('')
  const [dateEnd, setDateEnd] = useState('')
  const [showTerrain, setShowTerrain] = useState(false)
  const [densityMode, setDensityMode] = useState('off')
  const [densityState, setDensityState] = useState({ status: 'idle' })
  const [densityRequest, setDensityRequest] = useState(0)
  const [showTools, setShowTools] = useState(false)
  const [mapReady, setMapReady] = useState(false)
  // Set when the browser cannot create the map (e.g. no WebGL); the view then
  // says why instead of breaking the rest of the app.
  const [mapFailed, setMapFailed] = useState(null)

  const filteredGeojson = useMemo(() => {
    if (!dateStart && !dateEnd) return geojson || EMPTY
    const features = (geojson?.features || []).filter((f) => caseInRange(f.properties, dateStart, dateEnd))
    return { type: 'FeatureCollection', features }
  }, [geojson, dateStart, dateEnd])
  const filteredRef = useRef(filteredGeojson)
  filteredRef.current = filteredGeojson

  useEffect(() => {
    let map
    try {
      map = new maplibregl.Map({
        container: containerRef.current,
        style: OSM_STYLE,
        center: PR_CENTER,
        zoom: 8.2,
      })
    } catch (error) {
      setMapFailed(String(error?.message ?? error))
      return undefined
    }
    mapRef.current = map
    // Bottom-right, not top-right: the top-right corner holds the layer buttons
    // and date filter, and the zoom control used to sit on top of the last button.
    map.addControl(new maplibregl.NavigationControl({ showCompass: false }), 'bottom-right')

    // 'style.load' instead of 'load': the latter waits for raster tiles,
    // which never resolve offline, and the data layer would never appear.
    map.on('style.load', () => {
      // promoteId lets MapLibre feature-state key off geoid directly, so the
      // density choropleth (below) needs no client-side geometry mutation.
      map.addSource('municipios', { type: 'geojson', data: MUNICIPIOS_URL, promoteId: 'geoid' })
      map.addLayer({
        id: 'municipios-fill', type: 'fill', source: 'municipios',
        paint: { 'fill-color': DENSITY_FILL_COLOR, 'fill-opacity': DENSITY_FILL_OPACITY },
      }, 'osm')
      map.addLayer({
        id: 'municipios-line', type: 'line', source: 'municipios',
        paint: { 'line-color': '#33517b', 'line-width': 0.8 },
      }, 'osm')

      map.addSource('terrain-dem', {
        type: 'raster-dem', tiles: [TERRAIN_DEM_URL], tileSize: 256, encoding: 'terrarium',
        attribution: 'Terrain: AWS Terrarium (Mapzen/Joerd)',
      })
      map.addLayer({
        id: 'hillshade', type: 'hillshade', source: 'terrain-dem',
        paint: { 'hillshade-exaggeration': 0.6 },
        layout: { visibility: 'none' },
      }, 'osm')

      map.addSource('cases', {
        type: 'geojson',
        data: filteredRef.current || EMPTY,
        cluster: true,
        clusterMaxZoom: 12,
        clusterRadius: 40,
      })
      // Below the point/cluster layers so a dot or cluster bubble is never
      // hidden under the glow — the heatmap is a density backdrop, not a
      // replacement view.
      map.addLayer({
        id: 'cases-heatmap', type: 'heatmap', source: 'cases',
        layout: { visibility: showHeatmap ? 'visible' : 'none' },
        paint: { 'heatmap-intensity': 1, 'heatmap-radius': 22, 'heatmap-opacity': 0.65 },
      })
      map.addLayer({
        id: 'clusters', type: 'circle', source: 'cases', filter: ['has', 'point_count'],
        paint: {
          'circle-color': ['step', ['get', 'point_count'], '#64748b', 10, '#818cf8', 30, '#38bdf8'],
          'circle-radius': ['step', ['get', 'point_count'], 12, 10, 16, 30, 20],
          'circle-opacity': 0.85,
          'circle-stroke-color': '#0b1220',
          'circle-stroke-width': 1,
        },
      })
      map.addLayer({
        id: 'cluster-count', type: 'symbol', source: 'cases', filter: ['has', 'point_count'],
        layout: { 'text-field': ['get', 'point_count_abbreviated'], 'text-size': 11 },
        paint: { 'text-color': '#f8fafc' },
      })
      map.addLayer({
        id: 'cases-dot', type: 'circle', source: 'cases', filter: ['!', ['has', 'point_count']],
        paint: {
          'circle-radius': 5,
          'circle-color': TIER_COLOR,
          'circle-opacity': 0.85,
          'circle-stroke-color': '#0b1220',
          'circle-stroke-width': 1,
        },
      })
      readyRef.current = true
      setMapReady(true)
      map.on('mouseenter', 'cases-dot', () => (map.getCanvas().style.cursor = 'pointer'))
      map.on('mouseleave', 'cases-dot', () => (map.getCanvas().style.cursor = ''))
      // The panel shows the whole case record when the page can resolve it,
      // not only the properties the GeoJSON carries.
      const pinItems = (features) => featuresToItems(features).map((item) => ({
        ...item,
        properties: resolveRecordRef.current?.(item.properties) ?? item.properties,
      }))
      bindPinHover(map, {
        layers: PIN_LAYERS,
        isLocked: () => spatialToolActiveRef.current,
        onHover: ({ features, point }) => {
          const items = pinItems(features)
          if (!items.length) return
          pinPanelRef.current.preview({
            items,
            side: pinPanelSide(map, SIDE_LAYERS, { insets: insetsRef.current, pointerX: point.x }),
          })
        },
        onLeave: () => pinPanelRef.current.release(),
        onMove: (event) => pinPanelRef.current.track(event.point.x),
      })
      map.on('click', 'cases-dot', (e) => {
        if (spatialToolActiveRef.current) return
        // Where pins overlap, open the one the preview has been stepped to.
        const panel = pinPanelRef.current
        const items = pinItems(featuresAt(map, e.point, PIN_LAYERS))
        const chosen = panel.mode && sameItems(panel.items, items) ? panel.items[panel.index] : null
        panel.close()
        onSelectRef.current?.(chosen?.properties ?? e.features[0].properties)
      })
      map.on('mouseenter', 'clusters', () => (map.getCanvas().style.cursor = 'pointer'))
      map.on('mouseleave', 'clusters', () => (map.getCanvas().style.cursor = ''))
      map.on('click', 'clusters', async (e) => {
        if (spatialToolActiveRef.current) return
        const features = map.queryRenderedFeatures(e.point, { layers: ['clusters'] })
        const clusterId = features[0]?.properties?.cluster_id
        if (clusterId == null) return
        const zoom = await map.getSource('cases').getClusterExpansionZoom(clusterId)
        map.easeTo({ center: features[0].geometry.coordinates, zoom })
      })
    })

    return () => {
      readyRef.current = false
      mapRef.current = null
      // Without a WebGL context map.remove() throws ("this.painter is
      // undefined"); leaving the Map view must not take the app down.
      try { map.remove() } catch { /* already unusable */ }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useEffect(() => {
    if (!readyRef.current || !mapRef.current) return
    mapRef.current.getSource('cases')?.setData(filteredGeojson)
  }, [filteredGeojson])

  useEffect(() => {
    if (!readyRef.current || !mapRef.current) return
    mapRef.current.setLayoutProperty('cases-heatmap', 'visibility', showHeatmap ? 'visible' : 'none')
  }, [showHeatmap])

  useEffect(() => {
    if (!mapReady || !mapRef.current) return
    const map = mapRef.current
    map.setLayoutProperty('hillshade', 'visibility', showTerrain ? 'visible' : 'none')
    if (showTerrain) {
      map.setTerrain({ source: 'terrain-dem', exaggeration: 1.3 })
      map.easeTo({ pitch: 55, duration: 600 })
    } else {
      map.setTerrain(null)
      map.easeTo({ pitch: 0, duration: 600 })
    }
  }, [showTerrain, mapReady])

  useEffect(() => {
    if (!mapReady || !mapRef.current) return
    const map = mapRef.current
    map.setPaintProperty('municipios-fill', 'fill-color', densityMode === 'density' ? DENSITY_FILL_COLOR : NO_DENSITY_FILL)
    map.setPaintProperty('municipios-fill', 'fill-opacity', densityMode === 'density' ? DENSITY_FILL_OPACITY : 0.08)
  }, [densityMode, mapReady])

  const toggleDensity = () => {
    if (densityMode === 'density') {
      setDensityMode('off')
      setDensityState({ status: 'idle' })
      return
    }
    setDensityState({ status: 'loading' })
    setDensityMode('density')
  }

  const retryDensity = () => {
    setDensityState({ status: 'loading' })
    setDensityRequest((request) => request + 1)
  }

  useEffect(() => {
    if (densityMode !== 'density') return
    let cancelled = false
    getMunicipiosCaseDensity()
      .then((body) => {
        if (cancelled) return
        setDensityState({ status: 'ready', data: parseCaseDensity(body) })
      })
      .catch((error) => {
        if (!cancelled) setDensityState({ status: 'error', message: error instanceof Error ? error.message : String(error) })
      })
    return () => {
      cancelled = true
    }
  }, [densityMode, densityRequest])

  useEffect(() => {
    if (!mapReady || !mapRef.current) return undefined
    const map = mapRef.current
    const densityData = densityState.status === 'ready' ? densityState.data : null
    const apply = () => {
      try {
        for (const geoid of densityGeoidsRef.current) {
          map.removeFeatureState({ source: 'municipios', id: geoid }, 'case_count')
        }
        densityGeoidsRef.current.clear()
        if (densityMode === 'density' && densityData) {
          for (const [geoid, count] of Object.entries(densityData.byGeoid)) {
            map.setFeatureState({ source: 'municipios', id: geoid }, { case_count: count })
            densityGeoidsRef.current.add(geoid)
          }
        }
      } catch { /* source is still loading; sourcedata retries below */ }
    }
    const onSourceData = (event) => {
      if (event.sourceId === 'municipios' && event.isSourceLoaded) apply()
    }
    apply()
    map.on('sourcedata', onSourceData)
    return () => map.off('sourcedata', onSourceData)
  }, [densityMode, densityState, mapReady])

  // Centre the selected case in the part of the map no panel covers. Waits one
  // frame so the insets already include the case record that opens with it.
  const focusId = focus?.case_id ?? null
  const focusRef = useRef(focus)
  focusRef.current = focus
  useEffect(() => {
    const center = caseCenter(focusRef.current)
    if (!mapReady || !mapRef.current || !center) return undefined
    const frame = requestAnimationFrame(() => {
      const map = mapRef.current
      if (!map) return
      map.easeTo({ center, zoom: Math.max(map.getZoom(), FOCUS_ZOOM), offset: insetOffset(insetsRef.current), duration: 600 })
    })
    return () => cancelAnimationFrame(frame)
  }, [focusId, mapReady])

  // While another page covers it the canvas is hidden, and a window resize in
  // that time is not seen by MapLibre; measure once on the way back.
  useEffect(() => {
    if (active && mapReady) mapRef.current?.resize()
  }, [active, mapReady])

  // A hidden map shows no panel.
  useEffect(() => {
    if (!active) closePinPanel()
  }, [active, closePinPanel])

  const spatialToolTargets = useMemo(
    () => ({ Cases: () => filteredGeojson.features }),
    [filteredGeojson],
  )
  const spatialTools = useSpatialTools({ mapRef, mapReady, targets: spatialToolTargets, interactionLockRef: spatialToolActiveRef })

  if (mapFailed) {
    return (
      <div role="status" className="flex h-full w-full items-center justify-center p-6 text-center text-sm text-muted-foreground">
        Map unavailable: {mapFailed}
      </div>
    )
  }

  return (
    <div
      className="ovnis-map relative h-full w-full"
      style={{
        '--map-inset-top': `${insets.top}px`,
        '--map-inset-right': `${insets.right}px`,
        '--map-inset-bottom': `${insets.bottom}px`,
        '--map-inset-left': `${insets.left}px`,
      }}
    >
      <div ref={containerRef} className="h-full w-full" />

      {/* Everything drawn over the map sits in this frame: the part of the window
          no header, sidebar or panel covers. */}
      <div className="ovnis-map-frame">

      {/* Phone: a wrapped strip along the bottom (clear of the zoom control) instead of
          a top-left box that collided with the layer buttons. */}
      <div className={`ovnis-map-legend pointer-events-none absolute left-2 top-2 rounded bg-slate-900/80 px-2.5 py-2 text-[11px] text-slate-300 ${showTools ? 'shell-mobile:hidden ' : ''}shell-mobile:top-auto shell-mobile:bottom-9 shell-mobile:right-14 shell-mobile:flex shell-mobile:flex-wrap shell-mobile:gap-x-3 shell-mobile:gap-y-0.5`}>
        <div className="mb-1.5 text-[10px] uppercase tracking-wide text-slate-400 shell-mobile:mb-0 shell-mobile:w-full">Evidence tier</div>
        {TIER_LEGEND.map(({ tier, color, label }) => (
          <div key={tier} className="mb-0.5 flex items-center gap-1.5 last:mb-0 shell-mobile:mb-0">
            <span className="inline-block h-2 w-2 shrink-0 rounded-full" style={{ background: color }} />
            {label}
          </div>
        ))}
        {densityMode === 'density' && densityState.status === 'ready' && densityState.data.matchedCount > 0 && (
          <>
            <div className="mb-1.5 mt-2 border-t border-slate-800 pt-2 text-[10px] uppercase tracking-wide text-slate-400 shell-mobile:mb-0 shell-mobile:w-full">Case density</div>
            {[
              { label: '30+', color: '#38bdf8' },
              { label: '10–29', color: '#818cf8' },
              { label: '1–9', color: '#2563eb' },
              { label: '0', color: '#1e3a5f' },
            ].map(({ label, color }) => (
              <div key={label} className="mb-0.5 flex items-center gap-1.5 last:mb-0">
                <span className="inline-block h-2 w-2 shrink-0 rounded-sm" style={{ background: color }} />
                {label}
              </div>
            ))}
          </>
        )}
      </div>

      <div className="pointer-events-auto absolute right-2 top-2 flex flex-col items-end gap-1.5 shell-mobile:left-2">
        <div className="flex flex-wrap justify-end gap-1.5">
          <button
            type="button"
            aria-pressed={showHeatmap}
            onClick={() => setShowHeatmap((v) => !v)}
            className={`rounded border px-2 py-1 text-[11px] transition shell-mobile:min-h-11 shell-mobile:px-3 shell-mobile:text-xs ${showHeatmap ? 'border-sky-500/40 bg-sky-500/10 text-sky-300' : 'border-slate-800 bg-slate-900/80 text-slate-400 hover:text-slate-200'}`}
          >
            Heatmap
          </button>
          <button
            type="button"
            aria-pressed={showTerrain}
            onClick={() => setShowTerrain((v) => !v)}
            className={`rounded border px-2 py-1 text-[11px] transition shell-mobile:min-h-11 shell-mobile:px-3 shell-mobile:text-xs ${showTerrain ? 'border-teal-500/40 bg-teal-500/10 text-teal-300' : 'border-slate-800 bg-slate-900/80 text-slate-400 hover:text-slate-200'}`}
          >
            Terrain
          </button>
          <button
            type="button"
            aria-pressed={densityMode === 'density'}
            onClick={toggleDensity}
            className={`rounded border px-2 py-1 text-[11px] transition shell-mobile:min-h-11 shell-mobile:px-3 shell-mobile:text-xs ${densityMode === 'density' ? 'border-blue-500/40 bg-blue-500/10 text-blue-300' : 'border-slate-800 bg-slate-900/80 text-slate-400 hover:text-slate-200'}`}
          >
            Density{densityMode === 'density' ? ` · ${densityState.status}` : ''}
          </button>
          <button
            type="button"
            aria-pressed={showTools}
            onClick={() => setShowTools((v) => !v)}
            className={`rounded border px-2 py-1 text-[11px] transition shell-mobile:min-h-11 shell-mobile:px-3 shell-mobile:text-xs ${showTools ? 'border-pink-500/40 bg-pink-500/10 text-pink-300' : 'border-slate-800 bg-slate-900/80 text-slate-400 hover:text-slate-200'}`}
          >
            Spatial tools
          </button>
        </div>
        {densityMode === 'density' && densityState.status === 'error' && (
          <div className="max-w-[260px] rounded border border-red-500/40 bg-slate-900/90 px-2 py-1 text-[10px] text-red-300" role="alert">
            <div>Density unavailable; no zero-case inference was made.</div>
            <div className="truncate" title={densityState.message}>{densityState.message}</div>
            <button type="button" onClick={retryDensity} className="text-sky-300 underline">Retry density</button>
          </div>
        )}
        {densityMode === 'density' && densityState.status === 'ready' && (
          <div className="max-w-[300px] rounded border border-slate-800 bg-slate-900/90 px-2 py-1 text-[10px] text-slate-400" role="status">
            {densityState.data.matchedCount} matched · {densityState.data.unmatchedCount} unresolved · {densityState.data.totalCases} total · identity effect NONE · {densityState.data.scopeState}
          </div>
        )}
        <div className="flex items-center gap-1 rounded border border-slate-800 bg-slate-900/80 px-2 py-1 text-[11px] text-slate-400 shell-mobile:min-h-11 shell-mobile:flex-wrap">
          <input
            type="date"
            value={dateStart}
            onChange={(e) => setDateStart(e.target.value)}
            className="w-[110px] bg-transparent text-slate-300 dark:[color-scheme:dark] shell-mobile:w-[132px] shell-mobile:text-base"
            aria-label="Filter cases from date"
          />
          <span>–</span>
          <input
            type="date"
            value={dateEnd}
            onChange={(e) => setDateEnd(e.target.value)}
            className="w-[110px] bg-transparent text-slate-300 dark:[color-scheme:dark] shell-mobile:w-[132px] shell-mobile:text-base"
            aria-label="Filter cases to date"
          />
          {(dateStart || dateEnd) && (
            <>
              <span className="ml-1 text-slate-400">{filteredGeojson.features.length} shown</span>
              <button
                type="button"
                onClick={() => { setDateStart(''); setDateEnd('') }}
                className="ml-1 text-slate-400 hover:text-slate-300"
                aria-label="Clear date filter"
              >
                ×
              </button>
            </>
          )}
        </div>
      </div>

      {showTools && <div className="pointer-events-auto"><SpatialToolsPanel {...spatialTools} /></div>}
      {children}
      </div>

      <PinInfoPanel
        mode={pinPanel.mode}
        items={pinPanel.items.map((item) => ({ ...item, properties: projectCasePinRecord(item.properties) }))}
        index={pinPanel.index}
        side={pinPanel.side}
        insets={insets}
        label={pinLabels.label}
        labels={pinLabels}
        recordOptions={PIN_RECORD_OPTIONS}
        onIndexChange={pinPanel.setIndex}
        onClose={pinPanel.close}
        onExpand={() => {
          const item = pinPanel.items[pinPanel.index]
          pinPanel.close()
          if (item) onSelectRef.current?.(item.properties)
        }}
        onPointerEnter={pinPanel.hold}
        onPointerLeave={pinPanel.release}
      />
    </div>
  )
}
