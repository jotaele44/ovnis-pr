import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { ArrowLeft, List, Loader2, Play, Plus, RefreshCw, Search, Square, X } from 'lucide-react'
import LiveGlobeMap from '@/components/live/LiveGlobeMap'
import LiveFeed from '@/components/live/LiveFeed'
import LiveSourcesPanel from '@/components/live/LiveSourcesPanel'
import SubmitLinkDialog from '@/components/live/SubmitLinkDialog'
import { Button } from '@/components/ui/button'
import { useIsMobile } from '@/hooks/use-mobile'
import { getLiveFinds, getLiveStatus, reviewLiveFind, setLiveAutoscan, startLiveScan } from '@/lib/api'
import { useLocale } from '@/lib/locale'
import { distanceKm, formatKm, platformLabel, relativeTime, tourStops } from '@/lib/live-tour'
import { cn } from '@/lib/utils'

const TOUR_STEP_MS = 12000
const CATEGORIES = ['all', 'uap', 'cryptid', 'sky']
const BASES = [
  ['sat', 'live.layer.sat'],
  ['night', 'live.layer.night'],
  ['today', 'live.layer.today'],
  ['map', 'live.layer.map'],
]

function matches(find, query) {
  if (!query) return true
  const place = find.place || {}
  const haystack = [
    find.title, find.excerpt, find.author, find.outlet, find.platform, find.category,
    place.name, place.territory_name, find.region, ...(find.matched_terms || []),
  ].join(' ').toLowerCase()
  return query.toLowerCase().split(/\s+/).filter(Boolean).every((part) => haystack.includes(part))
}

function Chip({ active, onClick, children, label }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      aria-label={label}
      className={cn(
        'h-7 rounded-md border px-2 font-mono text-[10px] uppercase tracking-wider transition-colors',
        active ? 'border-emerald-400/60 bg-emerald-400/15 text-emerald-200' : 'border-slate-700/80 bg-slate-950/70 text-slate-400 hover:text-slate-200',
      )}
    >
      {children}
    </button>
  )
}

export default function LiveGlobe() {
  const { t } = useLocale()
  const isMobile = useIsMobile()
  const queryClient = useQueryClient()
  const [query, setQuery] = useState('')
  const [category, setCategory] = useState('all')
  const [onlyUnplaced, setOnlyUnplaced] = useState(false)
  const [selectedId, setSelectedId] = useState(null)
  const [tour, setTour] = useState({ active: false, index: 0 })
  const [baseLayer, setBaseLayer] = useState('sat')
  const [relief, setRelief] = useState(false)
  const [labels, setLabels] = useState(true)
  const [flyTarget, setFlyTarget] = useState(null)
  const [feedOpen, setFeedOpen] = useState(!isMobile)
  const [submitOpen, setSubmitOpen] = useState(false)
  const [sourcesOpen, setSourcesOpen] = useState(false)
  const [notice, setNotice] = useState(null)

  const status = useQuery({
    queryKey: ['live-status'],
    queryFn: getLiveStatus,
    refetchInterval: (q) => (q.state.data?.scanner?.running ? 2500 : 15000),
  })
  const running = Boolean(status.data?.scanner?.running)
  const finds = useQuery({
    queryKey: ['live-finds'],
    queryFn: () => getLiveFinds({ limit: 2000 }),
    refetchInterval: running ? 4000 : 30000,
  })

  // When a scan finishes, pull the new finds immediately.
  const lastFinished = status.data?.scanner?.last_finished_at
  useEffect(() => {
    if (lastFinished) queryClient.invalidateQueries({ queryKey: ['live-finds'] })
  }, [lastFinished, queryClient])

  const allFinds = useMemo(() => finds.data ?? [], [finds.data])
  const visible = useMemo(
    () => allFinds.filter((f) => (category === 'all' || f.category === category) && matches(f, query)),
    [allFinds, category, query],
  )
  const feedRows = useMemo(() => (onlyUnplaced ? visible.filter((f) => !f.place) : visible), [visible, onlyUnplaced])
  const unplacedCount = useMemo(() => visible.filter((f) => !f.place).length, [visible])
  const stops = useMemo(() => tourStops(visible), [visible])
  const selected = useMemo(() => allFinds.find((f) => f.find_id === selectedId) || null, [allFinds, selectedId])

  const flyTo = useCallback((find, opts = {}) => {
    if (!find?.place) return
    const r = find.place.radius_km || 20
    const zoom = r > 200 ? 4.6 : r > 60 ? 6 : r > 20 ? 7.4 : 8.6
    setFlyTarget({ lat: find.place.lat, lon: find.place.lon, zoom, bearing: opts.bearing ?? 0, key: `${find.find_id}-${Date.now()}` })
  }, [])

  const select = useCallback((id) => {
    setSelectedId(id)
    const find = allFinds.find((f) => f.find_id === id)
    if (find) flyTo(find)
  }, [allFinds, flyTo])

  // Tour: fly from stop to stop, hottest first, one every 12 seconds.
  const tourIndex = stops.length ? tour.index % stops.length : 0
  const current = tour.active ? stops[tourIndex] : null
  // The first stop is flown to from wherever the camera was, so it has no hop.
  const previous = tour.active && tour.index > 0 && stops.length > 1 ? stops[(tourIndex - 1 + stops.length) % stops.length] : null
  const upcoming = tour.active && stops.length > 1 ? stops[(tourIndex + 1) % stops.length] : null
  useEffect(() => {
    if (!tour.active || !current) return undefined
    setSelectedId(current.find_id)
    // A little rotation between stops; more would turn the raster labels upside down.
    flyTo(current, { bearing: ((tourIndex * 17) % 40) - 20 })
    const timer = setTimeout(() => setTour((s) => ({ ...s, index: s.index + 1 })), TOUR_STEP_MS)
    return () => clearTimeout(timer)
  }, [tour.active, tour.index, current?.find_id])

  const startTour = () => {
    if (!stops.length) return
    setTour({ active: true, index: 0 })
  }
  const stopTour = () => setTour((s) => ({ ...s, active: false }))

  const scan = useMutation({
    mutationFn: startLiveScan,
    onSuccess: () => {
      setNotice({ kind: 'ok', text: t('live.scan.started') })
      queryClient.invalidateQueries({ queryKey: ['live-status'] })
    },
    onError: (e) => setNotice({ kind: 'error', text: e.message }),
  })
  const autoscan = useMutation({
    mutationFn: setLiveAutoscan,
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['live-status'] }),
    onError: (e) => setNotice({ kind: 'error', text: e.message }),
  })
  const review = useMutation({
    mutationFn: ({ id, action }) => reviewLiveFind(id, action),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['live-finds'] })
      queryClient.invalidateQueries({ queryKey: ['live-status'] })
    },
    onError: (e) => setNotice({ kind: 'error', text: e.message }),
  })

  const autoscanMinutes = status.data?.scanner?.autoscan_minutes ?? 0
  const lastScan = status.data?.last_scan_at
  const statusText = status.isError
    ? t('live.status.offline')
    : running
      ? t('live.status.scanning')
      : autoscanMinutes
        ? t('live.status.watching')
        : t('live.status.idle')

  const card = current || selected
  const hopKm = current && previous ? distanceKm(previous.place, current.place) : null

  // Finds that name no mappable place: counted, and listed on demand.
  const unplacedButton = (
    <button
      type="button"
      onClick={() => { setOnlyUnplaced((v) => !v); setFeedOpen(true) }}
      aria-pressed={onlyUnplaced}
      data-testid="unplaced-count"
      className={cn('rounded-md border border-slate-700/70 bg-slate-950/80 px-2.5 py-1.5 font-mono text-xs text-slate-300 backdrop-blur hover:text-slate-100', isMobile ? 'self-start' : 'absolute left-3 top-1/2 -translate-y-1/2')}
    >
      {t('live.unplaced', { count: unplacedCount })}
    </button>
  )

  const filters = (
    <>
      <label className="flex h-9 items-center gap-2 rounded-lg border border-slate-700/70 bg-slate-950/80 px-3 backdrop-blur">
        <Search className="h-4 w-4 shrink-0 text-slate-400" aria-hidden="true" />
        <input
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder={t('live.search.placeholder')}
          aria-label={t('live.search.label')}
          className="h-full min-w-0 flex-1 bg-transparent text-sm text-slate-100 placeholder:text-slate-400 outline-none"
        />
      </label>
      <div className="flex flex-wrap gap-1.5" role="group" aria-label={t('live.layers')}>
        {BASES.map(([id, key]) => (
          <Chip key={id} active={baseLayer === id} onClick={() => setBaseLayer(id)}>{t(key)}</Chip>
        ))}
        <Chip active={relief} onClick={() => setRelief((v) => !v)}>{t('live.layer.relief')}</Chip>
        <Chip active={labels} onClick={() => setLabels((v) => !v)}>{t('live.layer.labels')}</Chip>
      </div>
      <div className="flex flex-wrap gap-1.5" role="group" aria-label={t('live.category')}>
        {CATEGORIES.map((c) => (
          <Chip key={c} active={category === c} onClick={() => setCategory(c)}>{t(`live.cat.${c}`)}</Chip>
        ))}
      </div>
    </>
  )

  return (
    <div className="relative h-dvh w-full overflow-hidden bg-[#030712] text-slate-200">
      <LiveGlobeMap
        finds={visible}
        selectedId={selectedId}
        onSelect={(id) => { stopTour(); select(id) }}
        baseLayer={baseLayer}
        relief={relief}
        labels={labels}
        flyTarget={flyTarget}
        bbox={status.data?.bbox}
        inset={isMobile ? { top: 320, bottom: 160 } : { right: feedOpen ? 380 : 0, bottom: card ? 180 : 0 }}
      />

      {/* Top-left: scanner status and the tour */}
      <div className="pointer-events-none absolute left-3 right-3 top-[calc(var(--safe-top)+0.75rem)] flex flex-col gap-2 shell-desktop:right-auto">
        <div className="pointer-events-auto flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg border border-slate-700/70 bg-slate-950/80 px-3 py-2 backdrop-blur">
          <Link to="/" className="inline-flex items-center gap-1 text-xs text-slate-400 hover:text-slate-100" aria-label={t('live.back')}>
            <ArrowLeft className="h-4 w-4" aria-hidden="true" />
          </Link>
          <span
            className={cn('h-2.5 w-2.5 shrink-0 rounded-full', status.isError ? 'bg-red-400' : running || autoscanMinutes ? 'bg-emerald-400 animate-pulse' : 'bg-slate-500')}
            aria-hidden="true"
          />
          <h1 data-testid="live-status" className="font-mono text-sm font-bold uppercase tracking-[0.2em] text-slate-100">
            {statusText}
          </h1>
          {tour.active && current ? (
            <span data-testid="tour-progress" className="font-mono text-xs uppercase tracking-wider text-amber-300">
              {t('live.tour.progress', { n: tourIndex + 1, total: stops.length })}
              {upcoming ? ` · ${t('live.tour.next')}: ${platformLabel(upcoming.platform)} · ${upcoming.author || upcoming.outlet || '—'}` : ''}
            </span>
          ) : (
            <span className="font-mono text-xs text-slate-400">
              {lastScan ? t('live.status.lastScan', { when: relativeTime(lastScan) }) : t('live.status.neverScanned')}
            </span>
          )}
          {tour.active ? (
            <Button type="button" size="sm" variant="destructive" onClick={stopTour} className="h-8 font-mono text-xs uppercase tracking-wider">
              <Square className="mr-1 h-3 w-3" aria-hidden="true" /> {t('live.tour.stop')}
            </Button>
          ) : (
            <Button
              type="button"
              size="sm"
              onClick={startTour}
              disabled={!stops.length}
              className="h-8 bg-amber-500/90 font-mono text-xs uppercase tracking-wider text-slate-950 hover:bg-amber-400"
            >
              <Play className="mr-1 h-3 w-3" aria-hidden="true" /> {t('live.tour.start')}
            </Button>
          )}
        </div>

        <div className="pointer-events-auto flex flex-wrap items-center gap-1.5">
          <Button type="button" size="sm" variant="secondary" onClick={() => scan.mutate()} disabled={running || scan.isPending} className="h-8 text-xs">
            {running ? <Loader2 className="mr-1 h-3.5 w-3.5 animate-spin" aria-hidden="true" /> : <RefreshCw className="mr-1 h-3.5 w-3.5" aria-hidden="true" />}
            {running ? t('live.scan.running') : t('live.scan.now')}
          </Button>
          <label className="inline-flex h-8 items-center gap-2 rounded-md border border-slate-700/80 bg-slate-950/70 px-2.5 text-xs text-slate-300">
            {t('live.autoscan')}
            <select
              aria-label={t('live.autoscan')}
              value={String(autoscanMinutes)}
              onChange={(e) => autoscan.mutate(Number(e.target.value))}
              className="bg-transparent text-slate-100 outline-none"
            >
              <option value="0">{t('live.autoscan.off')}</option>
              <option value="10">10 min</option>
              <option value="30">30 min</option>
              <option value="60">60 min</option>
            </select>
          </label>
          <Button type="button" size="sm" variant="secondary" onClick={() => setSourcesOpen(true)} className="h-8 text-xs">
            {t('live.sources.open')}
          </Button>
          <Button type="button" size="sm" variant="secondary" onClick={() => setSubmitOpen(true)} className="h-8 text-xs">
            <Plus className="mr-1 h-3.5 w-3.5" aria-hidden="true" /> {t('live.submit.open')}
          </Button>
        </div>

        {notice ? (
          <div
            role={notice.kind === 'error' ? 'alert' : 'status'}
            className={cn(
              'pointer-events-auto flex max-w-md items-start gap-2 rounded-md border px-3 py-2 text-xs',
              notice.kind === 'error' ? 'border-red-500/50 bg-red-950/80 text-red-200' : 'border-emerald-500/40 bg-emerald-950/80 text-emerald-200',
            )}
          >
            <span className="flex-1">{notice.text}</span>
            <button type="button" onClick={() => setNotice(null)} aria-label={t('live.dismissNotice')}>
              <X className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          </div>
        ) : null}
        {status.isError ? (
          <div role="alert" className="pointer-events-auto max-w-md rounded-md border border-red-500/50 bg-red-950/80 px-3 py-2 text-xs text-red-200">
            {t('live.error.backend', { message: status.error?.message || '' })}
          </div>
        ) : null}
        {isMobile ? <div className="pointer-events-auto flex flex-col gap-2">{filters}{unplacedButton}</div> : null}
      </div>

      {/* Top-right on desktop (in the left column on a phone): search, layers, filters */}
      {!isMobile ? <div className="absolute right-3 top-[calc(var(--safe-top)+0.75rem)] flex w-[360px] flex-col items-stretch gap-2">{filters}</div> : null}

      {!isMobile ? unplacedButton : null}

      {/* Bottom-left: the stop being flown to, or the selected find */}
      {card ? (
        <article
          data-testid="stop-card"
          className={cn(
            'absolute rounded-lg border border-slate-700/70 bg-slate-950/85 p-3 backdrop-blur',
            isMobile ? 'bottom-[calc(var(--safe-bottom)+5.5rem)] left-3 right-3' : 'bottom-6 left-3 w-[440px]',
          )}
        >
          <p className="font-mono text-[11px] uppercase tracking-widest text-emerald-300">
            {current ? t('live.card.nextStop') : t('live.card.selected')}
            {hopKm != null ? ` · ${formatKm(hopKm)}` : ''}
          </p>
          <h2 className="mt-1 line-clamp-2 text-lg font-semibold leading-snug text-slate-50">{card.title}</h2>
          <p className="mt-1 font-mono text-xs text-slate-400">
            {[card.place?.name || card.region || t('live.card.noPlace'), card.place?.territory_name !== card.place?.name ? card.place?.territory_name : null, card.published_at ? new Date(card.published_at).toLocaleDateString() : null]
              .filter(Boolean)
              .join(' · ')}
          </p>
          <p className="mt-1 text-xs text-slate-400">
            {platformLabel(card.platform)}
            {card.outlet && card.outlet !== platformLabel(card.platform) ? ` · ${card.outlet}` : ''}
            {card.author ? ` · ${card.author}` : ''}
            {` · ${t('live.card.score', { score: Math.round((card.anomaly_score ?? 0) * 100) })}`}
          </p>
          {card.place ? (
            <p className="mt-1 text-[11px] text-slate-400">
              {t('live.card.precision', { precision: t(`live.precision.${card.place.precision}`), radius: card.place.radius_km })}
            </p>
          ) : null}
          <div className="mt-2 flex flex-wrap gap-2">
            <a href={card.url} target="_blank" rel="noreferrer noopener" className="text-xs font-medium text-sky-300 underline-offset-2 hover:underline">
              {t('live.card.open')}
            </a>
            {!current ? (
              <button type="button" onClick={() => setSelectedId(null)} className="text-xs text-slate-400 hover:text-slate-200">
                {t('live.card.close')}
              </button>
            ) : null}
          </div>
        </article>
      ) : null}

      {/* Right / bottom: newest finds */}
      {isMobile && !feedOpen ? (
        <Button
          type="button"
          onClick={() => setFeedOpen(true)}
          className="absolute bottom-[calc(var(--safe-bottom)+2.5rem)] left-3 right-3 h-11"
        >
          <List className="mr-2 h-4 w-4" aria-hidden="true" /> {t('live.feed.show', { count: feedRows.length })}
        </Button>
      ) : null}
      {feedOpen ? (
        <LiveFeed
          rows={feedRows}
          loading={finds.isLoading}
          error={finds.isError ? finds.error : null}
          onRetry={() => finds.refetch()}
          selectedId={selectedId}
          onSelect={(id) => { stopTour(); select(id); if (isMobile) setFeedOpen(false) }}
          onReview={(id, action) => review.mutate({ id, action })}
          onlyUnplaced={onlyUnplaced}
          onClearUnplaced={() => setOnlyUnplaced(false)}
          onClose={isMobile ? () => setFeedOpen(false) : null}
          onScan={() => scan.mutate()}
          onSubmit={() => setSubmitOpen(true)}
          filtered={Boolean(query) || category !== 'all'}
          className={isMobile ? 'inset-x-0 bottom-0 h-[60dvh]' : 'bottom-6 right-3 top-[calc(var(--safe-top)+8.75rem)] w-[360px]'}
        />
      ) : null}

      <SubmitLinkDialog
        open={submitOpen}
        onOpenChange={setSubmitOpen}
        onCreated={(find, created) => {
          queryClient.invalidateQueries({ queryKey: ['live-finds'] })
          queryClient.invalidateQueries({ queryKey: ['live-status'] })
          setNotice({ kind: 'ok', text: created ? t('live.submit.added') : t('live.submit.duplicate') })
          setSelectedId(find.find_id)
          flyTo(find)
        }}
      />
      <LiveSourcesPanel open={sourcesOpen} onOpenChange={setSourcesOpen} status={status.data} />
    </div>
  )
}
