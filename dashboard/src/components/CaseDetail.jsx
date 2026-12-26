import React, { useState } from 'react'
import {
  Sheet, SheetContent, SheetHeader, SheetTitle, SheetDescription,
} from '@/components/ui/sheet'
import { Badge } from '@/components/ui/badge'
import { tierBadge } from '@/lib/format'
import {
  confidenceTone, locString, hasCoords, sourceFamilyMeta, sourceLabel, sourceUrl,
} from '@/lib/ovnis-format'
import { cn } from '@/lib/utils'
import { useLocale } from '@/lib/locale'
import { useIsMobile } from '@/hooks/use-mobile'
import { ExternalLink } from 'lucide-react'
import { PinInfoBody } from '@/components/pin-info'
import { projectCasePinRecord } from '@/lib/projectCasePinRecord'
import { usePinLabels } from '@/lib/pinLabels'

// Keep generic field and Raw JSON rendering scoped to selected display fields.
const RECORD_OPTIONS = { titleKey: 'case_id', subtitleKey: 'date_raw' }

export default function CaseDetail({ case: c, onClose }) {
  const isMobile = useIsMobile()
  const { t } = useLocale()
  const agency = c ? sourceFamilyMeta(c.source_family) : null
  const link = c ? sourceUrl(c) : null
  const pinLabels = usePinLabels()
  const [showAllFields, setShowAllFields] = useState(true)
  return (
    <Sheet open={!!c} onOpenChange={(o) => !o && onClose?.()} modal={isMobile}>
      {/* Desktop: a non-modal inspector on the right, below the header. Nothing
          is dimmed and the map behind it stays usable, so panning the map or
          choosing another case must not dismiss it: it closes with its button
          or Esc. Mobile: a modal bottom sheet (no persistent inspector), capped
          so the map/list stays visible behind it and padded for the home
          indicator. */}
      <SheetContent
        side={isMobile ? 'bottom' : 'right'}
        onInteractOutside={isMobile ? undefined : (event) => event.preventDefault()}
        style={isMobile ? undefined : { top: 'calc(var(--header-h) + var(--safe-top))', height: 'auto', maxWidth: 'min(100vw, 29rem)' }}
        className={cn(
          'bg-slate-950 border-slate-800 text-slate-200 overflow-y-auto',
          isMobile
            ? 'max-h-[85dvh] rounded-t-xl px-4 pb-[calc(1.5rem+var(--safe-bottom))]'
            : 'w-full sm:max-w-md',
        )}
      >
        {c && (
          <>
            <SheetHeader>
              <div className="flex items-center gap-2">
                <Badge variant="outline" className={cn('text-[10px]', tierBadge(c.evidence_tier))}>{c.evidence_tier}</Badge>
                <Badge variant="outline" className={cn('text-[10px]', confidenceTone(c.confidence))}>{c.confidence}</Badge>
                <span className="text-xs text-slate-400">{c.decade}</span>
              </div>
              <SheetTitle className="text-slate-100 text-left">{c.case_id} · {c.date_raw}</SheetTitle>
              <SheetDescription className="text-slate-400 text-left">{locString(c)}{!hasCoords(c) && ` · ${t('detail.noCoords')}`}</SheetDescription>
            </SheetHeader>

            <div className="mt-4 space-y-4 text-sm">
              <p className="text-slate-300 leading-relaxed">{c.description}</p>
              {c.description_en && c.description_en !== c.description && (
                <p className="text-slate-400 italic leading-relaxed">{c.description_en}</p>
              )}

              <Field label={t('detail.witness')}>
                {c.witness ? `${c.witness.class ?? '—'}${c.witness.count ? ` · ${c.witness.count}` : ''}${c.witness.name ? ` · ${c.witness.name}` : ''}` : '—'}
              </Field>
              <Field label={t('detail.evidenceType')}>{c.evidence_type ?? '—'}</Field>
              <Field label={t('detail.source')}>
                <div className="flex flex-wrap items-center gap-2">
                  {link ? (
                    <a
                      href={link}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex min-w-0 items-center gap-1 text-sky-300 underline decoration-sky-500/50 underline-offset-2 hover:text-sky-200 break-all"
                    >
                      <span>{sourceLabel(c)}</span>
                      <ExternalLink className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    </a>
                  ) : (
                    <span className="break-words">{sourceLabel(c)}</span>
                  )}
                  {!link && (
                    <Badge variant="outline" className="text-[10px] bg-amber-500/10 text-amber-300 border-amber-500/30">
                      {t('cases.noUrl')}
                    </Badge>
                  )}
                </div>
              </Field>
              {agency && (
                <Field label={t('detail.agency')}>
                  <Badge variant="outline" className={cn('text-[10px]', agency.badge)}>{agency.label}</Badge>
                </Field>
              )}
              {c.contradictions_or_gaps ? (
                <Field label={t('detail.gaps')}><span className="text-amber-300/90">{c.contradictions_or_gaps}</span></Field>
              ) : null}
              <Field label={t('detail.provenance')}>
                <span className="text-xs text-slate-400">{c.reviewer_action} · {t('detail.from')} {c.promoted_from} · {c.promoted_at?.slice?.(0, 10)} · {c.promoted_by}</span>
              </Field>
              <SourceMetadataStatus record={c} t={t} />
            </div>
            <section aria-labelledby="case-all-fields" className="mt-4 border-t border-slate-800 pt-3">
              <div className="flex items-center justify-between gap-2">
                <h3 id="case-all-fields" className="text-[11px] uppercase tracking-wide text-slate-400">
                  {t('detail.allFields')}
                </h3>
                <button
                  type="button"
                  aria-expanded={showAllFields}
                  aria-controls="case-all-fields-body"
                  onClick={() => setShowAllFields((open) => !open)}
                  className="text-[11px] text-sky-300 underline decoration-sky-500/50 underline-offset-2 hover:text-sky-200"
                >
                  {showAllFields ? t('detail.hideAllFields') : t('detail.showAllFields')}
                </button>
              </div>
              <div id="case-all-fields-body" hidden={!showAllFields} className="mt-2">
                {showAllFields && <PinInfoBody properties={projectCasePinRecord(c)} options={RECORD_OPTIONS} labels={pinLabels} />}
              </div>
            </section>
          </>
        )}
      </SheetContent>
    </Sheet>
  )
}

function Field({ label, children }) {
  return (
    <div className="space-y-0.5 border-t border-slate-900 pt-2">
      <div className="text-[11px] uppercase tracking-wide text-slate-400">{label}</div>
      <div className="text-slate-200">{children}</div>
    </div>
  )
}

// Raw locators and digests may identify unadjudicated evidence. The existing
// case ledger is the authority; report presence and digest syntax only. Never
// infer a source_ref from a source URL or hash a case row as source evidence.
function SourceMetadataStatus({ record, t }) {
  const missing = (value) => value == null || value === ''
  const ref = record.source_ref
  const digest = record.source_hash
  const refState = missing(ref) ? 'missing' :
    typeof ref === 'string' && ref.trim().length >= 3 && !/[\x00-\x1f\x7f]/.test(ref) ? 'recorded' : 'malformed'
  const digestState = missing(digest) ? 'missing' :
    typeof digest === 'string' && /^[0-9a-fA-F]{64}$/.test(digest) ? 'digest' : 'malformed'
  return (
    <section aria-label={t('detail.sourceMetadata')} className="space-y-1 border-t border-slate-900 pt-2">
      <h3 className="text-[11px] uppercase tracking-wide text-slate-400">{t('detail.sourceMetadata')}</h3>
      <dl className="text-xs text-slate-300 space-y-2">
        <div><dt className="text-slate-400">{t('detail.sourceReference')}</dt><dd>{t('detail.sourceState.' + refState)}</dd></div>
        <div><dt className="text-slate-400">{t('detail.sourceHash')}</dt><dd>{t('detail.sourceState.' + digestState)}</dd></div>
      </dl>
    </section>
  )
}
