import { useEffect, useRef } from 'react'
import * as maplibregl from 'maplibre-gl'
import maplibreWorkerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url'
import circle from '@turf/circle'
import { CATEGORY_COLOR } from '@/lib/live-tour'

// Globe of live finds over the Caribbean. One map instance for the page's life;
// layer switches and data updates change visibility and source data rather than
// rebuilding the style, so the camera and the tour are never interrupted.
maplibregl.setWorkerUrl(maplibreWorkerUrl)

// Free, keyless imagery. Esri World Imagery for daytime satellite, NASA GIBS
// for the night-lights composite and yesterday's true-colour pass, AWS terrain
// tiles for relief (same precedent as CaseMap's hillshade), OSM for a plain map.
function gibsDate() {
  const d = new Date(Date.now() - 24 * 3600 * 1000)
  return d.toISOString().slice(0, 10)
}

export const BASE_LAYERS = ['sat', 'night', 'today', 'map']

function buildStyle() {
  return {
    version: 8,
    projection: { type: 'globe' },
    sky: {
      'sky-color': '#0b1a33',
      'horizon-color': '#1d4ed8',
      'atmosphere-blend': ['interpolate', ['linear'], ['zoom'], 0, 1, 5, 1, 7, 0],
    },
    sources: {
      sat: {
        type: 'raster',
        tiles: ['https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}'],
        tileSize: 256,
        maxzoom: 18,
        attribution: 'Imagery © Esri, Maxar, Earthstar Geographics',
      },
      night: {
        type: 'raster',
        tiles: ['https://gibs.earthdata.nasa.gov/wmts/epsg3857/best/VIIRS_Black_Marble/default/2016-01-01/GoogleMapsCompatible_Level8/{z}/{y}/{x}.png'],
        tileSize: 256,
        maxzoom: 8,
        attribution: 'Night lights: NASA GIBS / Black Marble',
      },
      today: {
        type: 'raster',
        tiles: [`https://gibs.earthdata.nasa.gov/wmts/epsg3857/best/VIIRS_SNPP_CorrectedReflectance_TrueColor/default/${gibsDate()}/GoogleMapsCompatible_Level9/{z}/{y}/{x}.jpg`],
        tileSize: 256,
        maxzoom: 9,
        attribution: `Satellite pass ${gibsDate()}: NASA GIBS / VIIRS`,
      },
      map: {
        type: 'raster',
        tiles: ['https://a.tile.openstreetmap.org/{z}/{x}/{y}.png'],
        tileSize: 256,
        attribution: '© OpenStreetMap contributors',
      },
      labels: {
        type: 'raster',
        tiles: ['https://server.arcgisonline.com/ArcGIS/rest/services/Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}'],
        tileSize: 256,
        maxzoom: 18,
      },
      dem: {
        type: 'raster-dem',
        tiles: ['https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png'],
        tileSize: 256,
        encoding: 'terrarium',
        maxzoom: 12,
      },
      'scan-area': { type: 'geojson', data: { type: 'FeatureCollection', features: [] } },
      rings: { type: 'geojson', data: { type: 'FeatureCollection', features: [] } },
      finds: { type: 'geojson', data: { type: 'FeatureCollection', features: [] } },
    },
    layers: [
      { id: 'space', type: 'background', paint: { 'background-color': '#030712' } },
      ...BASE_LAYERS.map((id) => ({
        id: `base-${id}`,
        type: 'raster',
        source: id,
        layout: { visibility: id === 'sat' ? 'visible' : 'none' },
        paint: id === 'map' ? { 'raster-saturation': -0.6, 'raster-brightness-max': 0.7 } : {},
      })),
      {
        id: 'relief',
        type: 'hillshade',
        source: 'dem',
        layout: { visibility: 'none' },
        paint: { 'hillshade-exaggeration': 0.6, 'hillshade-shadow-color': '#000000' },
      },
      { id: 'labels', type: 'raster', source: 'labels', layout: { visibility: 'visible' }, paint: { 'raster-opacity': 0.85 } },
      {
        id: 'scan-area-line',
        type: 'line',
        source: 'scan-area',
        paint: { 'line-color': '#34d399', 'line-width': 1, 'line-dasharray': [3, 3], 'line-opacity': 0.6 },
      },
      {
        id: 'rings-fill',
        type: 'fill',
        source: 'rings',
        paint: { 'fill-color': ['get', 'color'], 'fill-opacity': ['case', ['get', 'selected'], 0.22, 0.1] },
      },
      {
        id: 'rings-line',
        type: 'line',
        source: 'rings',
        paint: { 'line-color': ['get', 'color'], 'line-width': ['case', ['get', 'selected'], 2, 1], 'line-opacity': 0.7 },
      },
      {
        id: 'finds-halo',
        type: 'circle',
        source: 'finds',
        paint: {
          'circle-radius': ['case', ['get', 'selected'], 18, ['get', 'fresh'], 13, 0],
          'circle-color': ['get', 'color'],
          'circle-opacity': 0.25,
          'circle-blur': 0.6,
        },
      },
      {
        id: 'finds-point',
        type: 'circle',
        source: 'finds',
        paint: {
          'circle-radius': ['case', ['get', 'selected'], 8, 6],
          'circle-color': '#0b1220',
          'circle-stroke-color': ['get', 'color'],
          'circle-stroke-width': ['case', ['get', 'selected'], 3, 2],
        },
      },
    ],
  }
}

const FRESH_MS = 6 * 3600 * 1000

function toCollections(finds, selectedId) {
  const points = []
  const rings = []
  const now = Date.now()
  for (const f of finds) {
    const p = f.place
    if (!p || p.lat == null || p.lon == null) continue
    const color = CATEGORY_COLOR[f.category] || '#a78bfa'
    const selected = f.find_id === selectedId
    const fresh = now - Date.parse(f.discovered_at || 0) < FRESH_MS
    const props = { find_id: f.find_id, color, selected, fresh }
    points.push({ type: 'Feature', geometry: { type: 'Point', coordinates: [p.lon, p.lat] }, properties: props })
    if (p.radius_km) {
      const ring = circle([p.lon, p.lat], p.radius_km, { units: 'kilometers', steps: 48 })
      ring.properties = props
      rings.push(ring)
    }
  }
  return {
    points: { type: 'FeatureCollection', features: points },
    rings: { type: 'FeatureCollection', features: rings },
  }
}

function bboxPolygon([w, s, e, n]) {
  return {
    type: 'FeatureCollection',
    features: [
      { type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: [[w, s], [e, s], [e, n], [w, n], [w, s]] } },
    ],
  }
}

// `inset` is the part of the screen the HUD covers ({ top, right, bottom, left }
// in px); the camera centres finds in what is left.
export default function LiveGlobeMap({ finds, selectedId, onSelect, baseLayer, relief, labels, flyTarget, bbox, inset }) {
  const containerRef = useRef(null)
  const mapRef = useRef(null)
  const readyRef = useRef(false)
  const onSelectRef = useRef(onSelect)
  onSelectRef.current = onSelect
  const latest = useRef({ finds, selectedId, bbox })
  latest.current = { finds, selectedId, bbox }

  useEffect(() => {
    if (!containerRef.current) return undefined
    let map
    try {
      map = new maplibregl.Map({
        container: containerRef.current,
        style: buildStyle(),
        center: [-72, 18.5],
        zoom: 2.6,
        minZoom: 1,
        maxPitch: 70,
        attributionControl: { compact: true },
      })
    } catch {
      // No WebGL (some CI browsers and old devices): the HUD and the feed
      // still work; only the globe is missing.
      return undefined
    }
    mapRef.current = map
    map.addControl(new maplibregl.NavigationControl({ visualizePitch: true }), 'bottom-right')
    map.on('load', () => {
      readyRef.current = true
      const { finds: f, selectedId: s, bbox: b } = latest.current
      const data = toCollections(f, s)
      map.getSource('finds')?.setData(data.points)
      map.getSource('rings')?.setData(data.rings)
      if (b) map.getSource('scan-area')?.setData(bboxPolygon(b))
    })
    map.on('click', 'finds-point', (e) => {
      const id = e.features?.[0]?.properties?.find_id
      if (id) onSelectRef.current?.(id)
    })
    map.on('mouseenter', 'finds-point', () => { map.getCanvas().style.cursor = 'pointer' })
    map.on('mouseleave', 'finds-point', () => { map.getCanvas().style.cursor = '' })
    return () => {
      readyRef.current = false
      mapRef.current = null
      map.remove()
    }
  }, [])

  useEffect(() => {
    const map = mapRef.current
    if (!map || !readyRef.current) return
    const data = toCollections(finds, selectedId)
    map.getSource('finds')?.setData(data.points)
    map.getSource('rings')?.setData(data.rings)
  }, [finds, selectedId])

  useEffect(() => {
    const map = mapRef.current
    if (!map || !readyRef.current || !bbox) return
    map.getSource('scan-area')?.setData(bboxPolygon(bbox))
  }, [bbox])

  useEffect(() => {
    const map = mapRef.current
    if (!map) return
    const apply = () => {
      for (const id of BASE_LAYERS) map.setLayoutProperty(`base-${id}`, 'visibility', id === baseLayer ? 'visible' : 'none')
      map.setLayoutProperty('relief', 'visibility', relief ? 'visible' : 'none')
      map.setLayoutProperty('labels', 'visibility', labels ? 'visible' : 'none')
    }
    if (map.isStyleLoaded()) apply()
    else map.once('load', apply)
  }, [baseLayer, relief, labels])

  const insetKey = JSON.stringify(inset || {})
  useEffect(() => {
    const map = mapRef.current
    if (!map) return
    map.setPadding({ top: 0, right: 0, bottom: 0, left: 0, ...JSON.parse(insetKey) })
  }, [insetKey])

  useEffect(() => {
    const map = mapRef.current
    if (!map || !flyTarget) return
    map.flyTo({
      center: [flyTarget.lon, flyTarget.lat],
      zoom: flyTarget.zoom ?? 7,
      pitch: flyTarget.pitch ?? 35,
      bearing: flyTarget.bearing ?? 0,
      speed: 0.55,
      curve: 1.6,
      essential: true,
    })
  }, [flyTarget])

  return (
    <div
      ref={containerRef}
      data-testid="live-globe"
      className="live-starfield h-full w-full"
      role="region"
      aria-label="Globe of live finds"
    />
  )
}
