import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { useLocale } from '@/lib/locale'
import { relativeTime } from '@/lib/live-tour'
import { cn } from '@/lib/utils'

const STATUS_TONE = {
  ok: 'text-emerald-300',
  zero_results: 'text-slate-300',
  blocked: 'text-red-300',
  rate_limited: 'text-amber-300',
  failed: 'text-red-300',
  no_credentials: 'text-amber-300',
  skipped: 'text-slate-400',
  disabled: 'text-slate-400',
}

// Where the scanner looks and how each source answered last time, including
// zero results, blocks and missing keys, so "no finds" is never mistaken for
// "nothing happened".
export default function LiveSourcesPanel({ open, onOpenChange, status }) {
  const { t } = useLocale()
  const adapters = status?.adapters ?? []
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[85dvh] overflow-y-auto border-slate-700 bg-slate-950 text-slate-200 sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>{t('live.sources.title')}</DialogTitle>
          <DialogDescription>{t('live.sources.description')}</DialogDescription>
        </DialogHeader>
        <ul className="space-y-3">
          {adapters.map((a) => {
            const run = a.last_run
            const state = !a.enabled ? 'disabled' : !a.has_credentials && !a.credentials_optional ? 'no_credentials' : run?.status
            return (
              <li key={a.id} data-testid={`source-${a.id}`} className="rounded-md border border-slate-800 p-3">
                <div className="flex items-center gap-2">
                  <span className="font-medium text-slate-100">{a.label}</span>
                  <span className={cn('ml-auto font-mono text-xs uppercase', STATUS_TONE[state] || 'text-slate-400')}>
                    {state ? t(`live.sources.state.${state}`) : t('live.sources.state.never')}
                  </span>
                </div>
                {run ? (
                  <p className="mt-1 text-xs text-slate-400">
                    {t('live.sources.lastRun', {
                      when: relativeTime(run.finished_at),
                      fetched: run.fetched ?? 0,
                      kept: run.kept ?? 0,
                      duplicates: run.duplicates ?? 0,
                      outside: run.out_of_region ?? 0,
                    })}
                  </p>
                ) : null}
                {run?.note ? <p className="mt-1 text-xs text-slate-400">{run.note}</p> : null}
                {run?.error ? <p className="mt-1 text-xs text-red-300">{run.error}</p> : null}
                {a.credentials?.length && !a.has_credentials ? (
                  <p className="mt-1 text-xs text-amber-200/90">
                    {a.credentials_optional
                      ? t('live.sources.optionalKeys', { keys: a.credentials.join(', ') })
                      : t('live.sources.needsKeys', { keys: a.credentials.join(', ') })}
                  </p>
                ) : null}
                {run?.requests?.some((r) => r.status !== 'ok' && r.status !== 'zero_results') ? (
                  <details className="mt-1 text-xs text-slate-400">
                    <summary className="cursor-pointer">{t('live.sources.problems')}</summary>
                    <ul className="mt-1 space-y-0.5 font-mono">
                      {run.requests.filter((r) => r.status !== 'ok' && r.status !== 'zero_results').map((r) => (
                        <li key={r.target}>{r.target}: {r.status}{r.error ? ` (${r.error})` : ''}</li>
                      ))}
                    </ul>
                  </details>
                ) : null}
              </li>
            )
          })}
        </ul>
        <p className="text-xs text-slate-400">{t('live.sources.links')}</p>
      </DialogContent>
    </Dialog>
  )
}
