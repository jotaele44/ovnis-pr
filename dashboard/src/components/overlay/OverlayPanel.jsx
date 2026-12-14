import { forwardRef } from 'react'
import { X } from 'lucide-react'
import { cn } from '@/lib/utils'

export const overlayPanelId = (id) => `overlay-panel-${id}`
export const overlayToggleId = (id) => `overlay-toggle-${id}`

// A floating, non-modal panel over the map. A closed panel stays mounted, so its
// search and filters survive, but it is hidden and inert: it takes no focus and is
// not announced. Closing returns focus to the button that opens the panel.
export const OverlayPanel = forwardRef(function OverlayPanel(
  { id, title, closeLabel, open, onClose, className, children },
  ref,
) {
  const close = () => {
    onClose?.()
    document.getElementById(overlayToggleId(id))?.focus()
  }
  return (
    <section
      ref={ref}
      id={overlayPanelId(id)}
      aria-label={title}
      hidden={!open}
      inert={!open}
      className={cn('ovnis-overlay-panel', className)}
    >
      {/* A div, not a header: the page has one banner. */}
      <div className="flex shrink-0 items-center justify-between gap-2 border-b border-slate-800 px-3 py-1.5">
        <h2 className="text-[11px] font-semibold uppercase tracking-wide text-slate-300">{title}</h2>
        <button
          type="button"
          onClick={close}
          aria-label={closeLabel}
          className="flex h-7 w-7 items-center justify-center rounded text-slate-400 hover:bg-slate-800 hover:text-slate-200"
        >
          <X className="h-3.5 w-3.5" aria-hidden="true" />
        </button>
      </div>
      <div className="min-h-0 flex-1">{children}</div>
    </section>
  )
})

export function OverlayToggle({ id, label, icon: Icon, open, onToggle, className }) {
  return (
    <button
      type="button"
      id={overlayToggleId(id)}
      aria-pressed={open}
      aria-controls={overlayPanelId(id)}
      title={label}
      data-compact="true"
      onClick={onToggle}
      className={cn('ovnis-chrome-button', className)}
    >
      {Icon && <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />}
      <span>{label}</span>
    </button>
  )
}
