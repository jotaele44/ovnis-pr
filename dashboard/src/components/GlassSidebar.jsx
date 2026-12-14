import { useEffect, useId, useRef, useState } from 'react'
import { Activity, BarChart3, ClipboardCheck, List, Map as MapIcon, Settings, X } from 'lucide-react'
import { SIDEBAR_OPACITY } from '@/hooks/useGlassSidebar'
import { useLocale } from '@/lib/locale'
import brandMark from '@/assets/icon-64.png?inline'

// Destinations map onto the existing view state. The Map entry exists only in the
// phone shell, where the map is its own view; on desktop Cases is the map view
// (the case list floats over it and can be hidden).
const GROUPS = (mobile) => [
  {
    id: 'explore',
    label: 'sidebar.explore',
    items: [
      { id: 'cases', icon: List },
      ...(mobile ? [{ id: 'map', icon: MapIcon }] : []),
      { id: 'stats', icon: BarChart3 },
    ],
  },
  {
    id: 'review',
    label: 'sidebar.review',
    items: [
      { id: 'candidates', icon: ClipboardCheck },
      { id: 'activity', icon: Activity },
    ],
  },
]
// The first three entries are drawn large, like the reference sidebar.
const PRIMARY_COUNT = 3

// The settings pill: a small popover with the sidebar opacity slider.
function SettingsPill({ sidebar }) {
  const { t } = useLocale()
  const [open, setOpen] = useState(false);
  const panelId = useId();
  const rootRef = useRef(null);
  const buttonRef = useRef(null);
  const percent = Math.round(sidebar.opacity * 100);

  useEffect(() => {
    if (!open) return undefined;
    const onKey = (event) => {
      if (event.key !== "Escape") return;
      event.stopPropagation();
      setOpen(false);
      buttonRef.current?.focus();
    };
    const onPointer = (event) => { if (!rootRef.current?.contains(event.target)) setOpen(false); };
    document.addEventListener("keydown", onKey, true);
    document.addEventListener("pointerdown", onPointer);
    return () => {
      document.removeEventListener("keydown", onKey, true);
      document.removeEventListener("pointerdown", onPointer);
    };
  }, [open]);

  return (
    <div className="relative" ref={rootRef}>
      {open && (
        <div
          id={panelId}
          role="group"
          aria-label={t("sidebar.settings")}
          className="absolute bottom-[calc(100%+0.6rem)] right-0 grid w-64 gap-2 rounded-2xl border border-border bg-popover/95 p-4 text-sm text-foreground shadow-2xl backdrop-blur-xl"
        >
          <div className="flex items-baseline justify-between">
            <label htmlFor={`${panelId}-opacity`} className="font-semibold">{t("sidebar.opacity")}</label>
            <output htmlFor={`${panelId}-opacity`} className="tabular-nums text-muted-foreground">{percent}%</output>
          </div>
          <input
            id={`${panelId}-opacity`}
            type="range"
            min={SIDEBAR_OPACITY.min * 100}
            max={SIDEBAR_OPACITY.max * 100}
            step={1}
            value={percent}
            aria-valuetext={`${percent}%`}
            onChange={(event) => sidebar.setOpacity(Number(event.target.value) / 100)}
            className="h-11 w-full accent-primary"
          />
          <button
            type="button"
            onClick={sidebar.resetOpacity}
            className="min-h-11 justify-self-start rounded-full border border-border px-4 hover:bg-secondary"
          >
            {t("sidebar.reset")}
          </button>
        </div>
      )}
      <div className="glass-pill">
        <button
          type="button"
          ref={buttonRef}
          aria-label={t("sidebar.settings")}
          aria-expanded={open}
          aria-controls={open ? panelId : undefined}
          onClick={() => setOpen((value) => !value)}
        >
          <Settings className="h-5 w-5" aria-hidden="true" />
        </button>
      </div>
    </div>
  );
}

export default function GlassSidebar({ sidebar, id, view, onChange, shellMobile = false }) {
  const { t } = useLocale()
  let index = 0
  return (
    <aside
      id={id}
      className="glass-sidebar"
      aria-label={t('sidebar.label')}
      aria-hidden={sidebar.open ? undefined : true}
      inert={!sidebar.open}
      data-open={sidebar.open ? 'true' : 'false'}
      data-instant={sidebar.instant ? 'true' : undefined}
      style={{ '--fd-sidebar-opacity': sidebar.opacity }}
      {...sidebar.swipe}
    >
      <div className="flex shrink-0 items-center gap-2.5 px-4 py-4">
        <img src={brandMark} alt="" aria-hidden="true" className="h-9 w-9 rounded-lg" />
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-bold tracking-tight text-foreground">OVNIS · Ovnis-PR</p>
          <p className="truncate text-[11px] text-muted-foreground">{t('app.subtitle')}</p>
        </div>
        {sidebar.mobile && (
          <button
            type="button"
            ref={sidebar.closeRef}
            onClick={() => sidebar.setOpen(false)}
            aria-label={t('sidebar.close')}
            aria-controls={id}
            className="flex h-11 w-11 items-center justify-center rounded-full hover:bg-secondary"
          >
            <X className="h-6 w-6" aria-hidden="true" />
          </button>
        )}
      </div>

      <div className="glass-sidebar__scroll">
        <nav aria-label={t('sidebar.nav')} className="space-y-3 px-2 py-1">
          {GROUPS(shellMobile).map((group) => (
            <section key={group.id}>
              <h2 className="px-3 pb-1 pt-2 text-xs font-semibold uppercase tracking-wider text-muted-foreground">{t(group.label)}</h2>
              <ul>
                {group.items.map((item) => {
                  const active = item.id === view
                  const Icon = item.icon
                  const position = index++
                  const primary = position < PRIMARY_COUNT
                  return (
                    <li key={item.id} className="glass-row py-0.5" style={{ '--row-index': position }}>
                      <button
                        type="button"
                        onClick={() => { onChange(item.id); sidebar.closeOnMobile() }}
                        aria-current={active ? 'page' : undefined}
                        className={`flex min-h-11 w-full items-center gap-3 rounded-xl px-3 py-2 text-left font-semibold transition ${primary ? 'text-xl' : 'text-sm'} ${
                          active
                            ? 'bg-primary/15 text-primary ring-1 ring-primary/25'
                            : 'text-foreground/85 hover:bg-secondary hover:text-foreground'
                        }`}
                      >
                        <Icon className={`shrink-0 ${primary ? 'h-6 w-6' : 'h-4 w-4'}`} aria-hidden="true" />
                        <span className="truncate">{t(`nav.${item.id}`)}</span>
                      </button>
                    </li>
                  )
                })}
              </ul>
            </section>
          ))}
        </nav>
      </div>

      <div className="glass-sidebar__dock">
        <SettingsPill sidebar={sidebar} />
      </div>
    </aside>
  )
}
