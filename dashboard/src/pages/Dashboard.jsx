import { Fragment, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import { Eye, List, Maximize2, PanelLeft } from 'lucide-react'
import { useGeojson, useCases, useHealth } from '@/lib/hooks'
import { Tabs, TabsList, TabsTrigger, TabsContent } from '@/components/ui/tabs'
import CaseMap from '@/components/CaseMap'
import CaseGrid from '@/components/CaseGrid'
import CaseDetail from '@/components/CaseDetail'
import StatsPanel from '@/components/StatsPanel'
import CandidateReview from '@/components/CandidateReview'
import ProgramTimeline from '@/components/ProgramTimeline'
import MobileNav from '@/components/MobileNav'
import GlassSidebar from '@/components/GlassSidebar'
import { useGlassSidebar } from '@/hooks/useGlassSidebar'
import TopControls from '@/components/TopControls'
import {
  FEDERATION_NO_INSETS as NO_INSETS,
  FederationOverlayPanel as OverlayPanel,
  FederationOverlayToggle as OverlayToggle,
  useFederationOverlayLayout as useOverlayLayout,
} from '@pr-federation/react'
import { useIsMobile } from '@/hooks/use-mobile'
import { useLocale } from '@/lib/locale'
import brandMark from "@/assets/icon-64.png?inline";
import HomeBrand from "@/components/HomeBrand.js"
import { scrollRegion } from '@/lib/scrollRegion'
import { slideTabs } from '@/lib/tabTransition'

const PROGRAM_TIMELINE = [
  { id:'ovnis-sweep', phase:'NOW', title:'Primary-source case sweep', detail:'Search government, archival, maritime, aviation, and local records for new Puerto Rico UAP/USO evidence.', category:'Discovery' },
  { id:'ovnis-intake', phase:'NEXT', title:'Evidence intake', detail:'Freeze source manifestations, transcribe records, and preserve exact provenance before interpretation.', category:'Evidence' },
  { id:'ovnis-dedupe', phase:'NEXT', title:'Identity and duplicate adjudication', detail:'Separate candidate events, aliases, and source manifestations without merging on name/date proximity.', category:'Review' },
  { id:'ovnis-timeline', phase:'QUEUED', title:'Chronology reconciliation', detail:'Bind validated events into the historical timeline while preserving unresolved contradictions.', category:'Timeline' },
  { id:'ovnis-cert', phase:'BLOCKED', title:'Corpus certification', detail:'Final promotion waits on source closure, duplicate/edge adjudication, and zero unresolved residue in scope.', category:'Certification' },
]

// Statistics, Candidates and Activity show data that is not drawn on the map, so
// they are ordinary pages. Cases and Map are views of the map itself.
const MAP_VIEWS = ['cases', 'map']
const PANEL_GAP = 12
const DETAIL_WIDTH = 464
const MIN_FREE_WIDTH = 320

const sameInsets = (a, b) => a.top === b.top && a.right === b.right && a.bottom === b.bottom && a.left === b.left

export default function Dashboard() {
  const { data: geojson } = useGeojson()
  const caseQuery = useCases()
  const cases = Array.isArray(caseQuery.data) ? caseQuery.data : []
  // An empty list only means "no cases" once the ledger has actually answered.
  const corpusState = caseQuery.isPending ? 'checking'
    : caseQuery.isError || !Array.isArray(caseQuery.data) ? 'unavailable'
    : cases.length ? 'ready' : 'empty'
  const { data: health, isError: healthError, isLoading: healthLoading } = useHealth()
  const [selected, setSelected] = useState(null)
  // The control that opened the case detail, so closing it puts focus back there
  // instead of dropping it on <body>. A map pin has no such control.
  const caseOpenerRef = useRef(null)
  const openFromLedger = (record, opener) => {
    caseOpenerRef.current = opener ?? null
    setSelected(record)
  }
  const restoreCaseOpener = (event) => {
    const opener = caseOpenerRef.current
    caseOpenerRef.current = null
    if (!opener?.isConnected || !opener.getClientRects().length || opener.closest('[inert],[hidden]')) return
    event.preventDefault()
    opener.focus({ preventScroll: true })
  }
  const [view, setView] = useState('cases')
  const [mapOnly, setMapOnly] = useState(false)
  const [insets, setInsets] = useState(NO_INSETS)
  const isMobile = useIsMobile()
  // Between two header tabs the content slides in from the side the tab is on.
  // The slide snapshots the page before and after, so the change has to be in
  // the DOM by the time the callback returns: hence flushSync.
  const changeView = (next) => {
    if (!slideTabs(view, next, () => flushSync(() => setView(next)))) setView(next)
  }
  const sidebar = useGlassSidebar()
  const panels = useOverlayLayout('ovnis.panels', ['cases'], { defaultOpen: ['cases'] })
  const { t } = useLocale()
  const headerRef = useRef(null)
  const panelRef = useRef(null)
  const navRef = useRef(null)
  const mapOnlyRef = useRef(null)
  const showControlsRef = useRef(null)

  const up = !healthError && health?.status === 'ok'
  // Three states, not two. "connecting…" was shown indefinitely once the health
  // request started failing, so an unreachable backend looked like a slow one.
  const healthLabel = healthError
    ? t('health.unreachable')
    : healthLoading || !health
      ? t('health.connecting')
      : t('health.summary', { master: health.master, mapped: health.mapped, unmapped: health.unmapped })
  // A map pin carries only part of its case; the panels show the whole record.
  const resolveCase = (props) => cases.find((c) => c.case_id === props.case_id) ?? props
  const selectByProps = (props) => {
    caseOpenerRef.current = null
    setSelected(resolveCase(props))
  }

  // One map for the whole visit. It is shown on the map views and only hidden,
  // never unmounted, elsewhere, so its camera, layers and filters survive. On a
  // phone the case list is a full sheet over it, so there it shows on Map only.
  const mapVisible = isMobile ? view === 'map' : MAP_VIEWS.includes(view)
  const chromeHidden = mapOnly && mapVisible
  const casesOpen = panels.isOpen('cases')
  const sidebarOpen = sidebar.open && !chromeHidden
  const hasSelection = Boolean(selected)

  // How much of each edge the floating chrome covers. Passed to the map so its
  // controls and camera moves use the free part; the map itself is never resized.
  const measure = useCallback(() => {
    if (chromeHidden) return NO_INSETS
    const aside = document.getElementById('app-sidebar')
    const left = sidebarOpen && !sidebar.mobile && aside ? aside.offsetLeft + aside.offsetWidth + PANEL_GAP : 0
    let right = 0
    if (!isMobile) {
      if (casesOpen) right = (panelRef.current?.offsetWidth || 440) + 2 * PANEL_GAP
      if (hasSelection) right = Math.max(right, Math.min(DETAIL_WIDTH, window.innerWidth))
      // A narrow window keeps a usable strip of map rather than none.
      right = Math.max(0, Math.min(right, window.innerWidth - left - MIN_FREE_WIDTH))
    }
    return {
      top: headerRef.current?.offsetHeight ?? 0,
      right,
      bottom: isMobile ? navRef.current?.offsetHeight ?? 0 : 0,
      left,
    }
  }, [chromeHidden, sidebarOpen, sidebar.mobile, isMobile, casesOpen, hasSelection])

  useLayoutEffect(() => {
    const update = () => setInsets((current) => {
      const next = measure()
      return sameInsets(current, next) ? current : next
    })
    update()
    window.addEventListener('resize', update)
    return () => window.removeEventListener('resize', update)
  }, [measure, view])

  // Map only: hide every control, leave one button (and Esc / Alt+M) to bring
  // them back. Focus follows, so a keyboard user is never left on a hidden control.
  const wasHidden = useRef(false)
  useEffect(() => {
    if (chromeHidden) showControlsRef.current?.focus()
    else if (wasHidden.current) mapOnlyRef.current?.focus()
    wasHidden.current = chromeHidden
  }, [chromeHidden])
  useEffect(() => {
    if (!mapVisible) return undefined
    const onKey = (event) => {
      if (event.altKey && !event.ctrlKey && !event.metaKey && event.code === 'KeyM') {
        event.preventDefault()
        setMapOnly((value) => !value)
      } else if (event.key === 'Escape' && chromeHidden && !hasSelection) {
        setMapOnly(false)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [mapVisible, chromeHidden, hasSelection])

  const mapLegend = (
    <div className="pointer-events-none absolute bottom-2 left-2 rounded bg-slate-900/80 px-2 py-1 text-[11px] text-slate-400">
      {t('map.legend', { count: geojson?.features?.length ?? 0 })}
    </div>
  )

  // Behind the full-screen mobile overlay nothing may take focus.
  const covered = sidebar.mobile && sidebarOpen

  // On desktop the four views are tabs in the header; on a phone they are the
  // bottom navigation.
  const tab = view === 'map' ? 'cases' : view
  const Shell = isMobile ? Fragment : Tabs
  const shellProps = isMobile ? {} : { value: tab, onValueChange: changeView, className: 'contents' }
  const page = 'mx-auto h-full w-full max-w-5xl'

  return (
    <div
      className="ovnis-pushed flex flex-col h-dvh bg-slate-950 text-slate-200 pl-[var(--safe-left)] pr-[var(--safe-right)]"
      data-sidebar={sidebarOpen ? 'open' : 'closed'}
      data-instant={sidebar.instant ? 'true' : undefined}
    >
      <div
        role="region"
        aria-label={t('shell.map')}
        className="ovnis-map-host"
        data-visible={mapVisible ? 'true' : 'false'}
        inert={!mapVisible || covered}
      >
        <CaseMap geojson={geojson} onSelect={selectByProps} resolveRecord={resolveCase} insets={insets} focus={selected} active={mapVisible}>
          {mapLegend}
        </CaseMap>
      </div>

      <GlassSidebar sidebar={chromeHidden ? { ...sidebar, open: false } : sidebar} id="app-sidebar" view={view} onChange={changeView} shellMobile={isMobile} />

      <Shell {...shellProps}>
      {/* Header: 54px + the top safe area (notch / status bar). On a phone
          the health text collapses to its dot (the text moves to the More sheet and
          stays available to screen readers) so the controls fit at 390px. */}
      <header
        ref={headerRef}
        hidden={chromeHidden}
        inert={covered || chromeHidden}
        className="ovnis-header shrink-0 flex items-center gap-2 border-b border-slate-800 px-3 pt-[var(--safe-top)] min-h-[calc(var(--header-h)+var(--safe-top))] shell-desktop:px-4"
      >
        <button
          type="button"
          ref={sidebar.toggleRef}
          onClick={sidebar.toggle}
          aria-label={sidebar.open ? t('sidebar.close') : t('sidebar.open')}
          aria-expanded={sidebar.open}
          aria-controls="app-sidebar"
          aria-keyshortcuts="Control+Backslash Meta+Backslash"
          className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg text-slate-300 hover:bg-slate-800 shell-desktop:h-8 shell-desktop:w-8"
        >
          <PanelLeft className="h-4 w-4" aria-hidden="true" />
        </button>
        <HomeBrand brandMark={brandMark} label={t('nav.home')} onHome={()=>{setView('cases');setMapOnly(false)}} />
        <div className="min-w-0 flex-1">
          <h1 className="truncate text-sm font-semibold text-slate-100 leading-none">OVNIs</h1>
          <p className="mt-0.5 truncate text-[11px] text-slate-400">{t('app.subtitle')}</p>
        </div>
        {!isMobile && (
          <TabsList aria-label={t('shell.views')} className="grid shrink-0 grid-cols-4 bg-slate-900">
            <TabsTrigger value="cases" className="text-xs max-xl:px-2">{t('nav.cases')}</TabsTrigger>
            <TabsTrigger value="stats" className="text-xs max-xl:px-2">{t('nav.stats')}</TabsTrigger>
            <TabsTrigger value="candidates" className="text-xs max-xl:px-2">{t('nav.candidates')}</TabsTrigger>
            <TabsTrigger value="activity" className="text-xs max-xl:px-2">{t('nav.activity')}</TabsTrigger>
          </TabsList>
        )}
        <div className="flex min-w-0 items-center gap-2 text-xs text-slate-400">
          <span className={`inline-flex h-2 w-2 shrink-0 rounded-full ${up ? 'bg-emerald-400 animate-pulse' : 'bg-red-400'}`} />
          <span role={healthError ? 'alert' : undefined} className={isMobile ? 'sr-only' : 'truncate max-[1399px]:sr-only'}>{healthLabel}</span>
        </div>
        {mapVisible && !isMobile && (
          <OverlayToggle id="cases" label={t('shell.caseList')} icon={List} open={casesOpen} onToggle={() => panels.toggle('cases')} className="ovnis-chrome-button shrink-0" data-collapse="true" />
        )}
        {mapVisible && (
          <button
            type="button"
            ref={mapOnlyRef}
            onClick={() => setMapOnly(true)}
            aria-label={t('shell.mapOnly')}
            aria-keyshortcuts="Alt+M"
            title={t('shell.mapOnly')}
            className="ovnis-chrome-button shrink-0 justify-center px-0 w-8 shell-mobile:h-11 shell-mobile:w-11"
          >
            <Maximize2 className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        )}
        <TopControls />
      </header>

      <div
        className="ovnis-content flex flex-1 min-h-0 flex-col"
        data-over-map={mapVisible ? 'true' : 'false'}
        hidden={chromeHidden}
        inert={covered || chromeHidden}
      >
      {isMobile ? (
          <main className="relative flex-1 min-h-0">
            {/* The case list stays mounted so its search, filters and page survive a
                trip to another view; the others mount on demand. */}
            <section hidden={view !== 'cases'} className="h-full">
              <CaseGrid cases={cases} corpusState={corpusState} selectedId={selected?.case_id} onSelect={openFromLedger} />
            </section>
            {view === 'stats' && <section className="h-full"><StatsPanel /></section>}
            {view === 'candidates' && <section className="h-full"><CandidateReview /></section>}
            {view === 'activity' && (
              <section {...scrollRegion("Activity")} className="h-full overflow-y-auto p-3">
                <ProgramTimeline producerId="ovnis-pr" items={PROGRAM_TIMELINE} compact />
              </section>
            )}
          </main>
      ) : (
        <>
          <TabsContent value="cases" className="relative mt-0 flex-1 min-h-0">
            <OverlayPanel
              panelRef={panelRef}
              className="ovnis-overlay-panel"
              bodyClassName="ovnis-overlay-panel-body"
              id="cases"
              title={t('nav.cases')}
              closeLabel={t('shell.closePanel', { title: t('nav.cases') })}
              open={casesOpen}
              onClose={() => panels.close('cases')}
            >
              <CaseGrid cases={cases} corpusState={corpusState} selectedId={selected?.case_id} onSelect={openFromLedger} />
            </OverlayPanel>
          </TabsContent>
          <TabsContent value="stats" className="mt-0 flex-1 min-h-0">
            <div className={page}><StatsPanel /></div>
          </TabsContent>
          <TabsContent value="candidates" className="mt-0 flex-1 min-h-0">
            <div className={page}><CandidateReview /></div>
          </TabsContent>
          <TabsContent value="activity" className="mt-0 flex-1 min-h-0 overflow-y-auto">
            <div className={`${page} h-auto p-3`}>
              <ProgramTimeline producerId="ovnis-pr" items={PROGRAM_TIMELINE} compact />
            </div>
          </TabsContent>
        </>
      )}
      </div>
      {isMobile && (
        <div ref={navRef} hidden={chromeHidden} inert={covered || chromeHidden} className="ovnis-header shrink-0">
          <MobileNav view={view} onChange={changeView} status={healthLabel} />
        </div>
      )}
      </Shell>

      {chromeHidden && (
        <button type="button" ref={showControlsRef} onClick={() => setMapOnly(false)} className="ovnis-chrome-button ovnis-show-controls">
          <Eye className="h-3.5 w-3.5" aria-hidden="true" />
          <span>{t('shell.showControls')}</span>
        </button>
      )}

      <CaseDetail case={selected} onClose={() => setSelected(null)} onCloseAutoFocus={restoreCaseOpener} />
    </div>
  )
}
