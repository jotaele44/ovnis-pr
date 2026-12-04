import { Check, ExternalLink, Flag, Loader2, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useLocale } from '@/lib/locale'
import { categoryColor, platformLabel, relativeTime } from '@/lib/live-tour'
import { cn } from '@/lib/utils'

// Newest finds land here. Each row selects its find on the globe and carries
// the curator actions: keep, stage for case review, or dismiss. Nothing here
// edits a case; the review is an appended row in data/live/live_reviews.jsonl.
export default function LiveFeed({
  rows, loading, error, onRetry, selectedId, onSelect, onReview, onlyUnplaced, onClearUnplaced,
  onClose, onScan, onSubmit, filtered, className,
}) {
  const { t } = useLocale()
  return (
    <section
      aria-label={t('live.feed.title')}
      className={cn('absolute flex flex-col overflow-hidden rounded-lg border border-slate-700/70 bg-slate-950/85 backdrop-blur', className)}
    >
      <header className="flex items-center gap-2 border-b border-slate-800 px-3 py-2">
        <h2 className="flex-1 font-mono text-xs uppercase tracking-widest text-slate-300">
          {onlyUnplaced ? t('live.feed.unplacedTitle') : t('live.feed.title')}
          <span data-testid="feed-count" className="ml-2 text-slate-400">{rows.length}</span>
        </h2>
        {onlyUnplaced ? (
          <button type="button" onClick={onClearUnplaced} className="text-xs text-sky-300 hover:underline">
            {t('live.feed.showAll')}
          </button>
        ) : null}
        {onClose ? (
          <button type="button" onClick={onClose} aria-label={t('live.feed.close')} className="p-1 text-slate-400 hover:text-slate-100">
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        ) : null}
      </header>

      <div className="min-h-0 flex-1 overflow-y-auto">
        {loading ? (
          <div role="status" className="flex items-center gap-2 p-4 text-sm text-slate-400">
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> {t('live.feed.loading')}
          </div>
        ) : error ? (
          <div role="alert" className="space-y-2 p-4 text-sm text-red-200">
            <p>{t('live.feed.error', { message: error.message })}</p>
            <Button type="button" size="sm" variant="secondary" onClick={onRetry}>{t('live.feed.retry')}</Button>
          </div>
        ) : rows.length === 0 ? (
          <div className="space-y-3 p-4 text-sm text-slate-400">
            <p className="font-medium text-slate-200">{filtered ? t('live.feed.emptyFiltered') : t('live.feed.empty')}</p>
            {!filtered ? (
              <>
                <p>{t('live.feed.emptyHint')}</p>
                <div className="flex flex-wrap gap-2">
                  <Button type="button" size="sm" onClick={onScan}>{t('live.scan.now')}</Button>
                  <Button type="button" size="sm" variant="secondary" onClick={onSubmit}>{t('live.submit.open')}</Button>
                </div>
              </>
            ) : null}
          </div>
        ) : (
          <ol>
            {rows.map((f) => (
              <li
                key={f.find_id}
                data-testid="live-find"
                className={cn('border-b border-slate-800/80 px-3 py-2.5', f.find_id === selectedId && 'bg-slate-800/60')}
              >
                <button type="button" onClick={() => onSelect(f.find_id)} className="block w-full text-left">
                  <div className="flex items-center gap-2 font-mono text-[10px] uppercase tracking-wider text-slate-400">
                    <span className="h-2 w-2 shrink-0 rounded-full" style={{ background: categoryColor(f.category) }} aria-hidden="true" />
                    <span className="text-slate-300">{platformLabel(f.platform)}</span>
                    <span className="truncate">{f.outlet && f.outlet !== platformLabel(f.platform) ? f.outlet : ''}</span>
                    <span className="ml-auto shrink-0">{relativeTime(f.published_at || f.discovered_at)}</span>
                  </div>
                  <p className="mt-1 line-clamp-2 text-sm leading-snug text-slate-100">{f.title}</p>
                  <p className="mt-0.5 text-xs text-slate-400">
                    {f.place ? f.place.name : f.region || (f.place_candidates?.length ? t('live.feed.ambiguous', { count: f.place_candidates.length }) : t('live.card.noPlace'))}
                    {' · '}
                    {t('live.card.score', { score: Math.round((f.anomaly_score ?? 0) * 100) })}
                    {f.prosaic_hints?.length ? ` · ${t('live.feed.prosaic', { hints: f.prosaic_hints.join(', ') })}` : ''}
                    {f.review_state && f.review_state !== 'unreviewed' ? ` · ${t(`live.review.state.${f.review_state}`)}` : ''}
                  </p>
                </button>
                <div className="mt-1.5 flex items-center gap-3 text-xs">
                  <a href={f.url} target="_blank" rel="noreferrer noopener" className="inline-flex items-center gap-1 text-sky-300 hover:underline">
                    <ExternalLink className="h-3 w-3" aria-hidden="true" /> {t('live.card.open')}
                  </a>
                  <button type="button" onClick={() => onReview(f.find_id, 'keep')} className="inline-flex items-center gap-1 text-slate-400 hover:text-emerald-300" aria-label={t('live.review.keepFor', { title: f.title })}>
                    <Check className="h-3 w-3" aria-hidden="true" /> {t('live.review.keep')}
                  </button>
                  <button type="button" onClick={() => onReview(f.find_id, 'stage')} className="inline-flex items-center gap-1 text-slate-400 hover:text-amber-300" aria-label={t('live.review.stageFor', { title: f.title })}>
                    <Flag className="h-3 w-3" aria-hidden="true" /> {t('live.review.stage')}
                  </button>
                  <button type="button" onClick={() => onReview(f.find_id, 'dismiss')} className="inline-flex items-center gap-1 text-slate-400 hover:text-red-300" aria-label={t('live.review.dismissFor', { title: f.title })}>
                    <X className="h-3 w-3" aria-hidden="true" /> {t('live.review.dismiss')}
                  </button>
                </div>
              </li>
            ))}
          </ol>
        )}
      </div>
      <footer className="border-t border-slate-800 px-3 py-1.5 font-mono text-[10px] text-slate-400">{t('live.feed.footer')}</footer>
    </section>
  )
}
