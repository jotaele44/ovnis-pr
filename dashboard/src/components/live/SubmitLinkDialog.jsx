import { useState } from 'react'
import { useMutation } from '@tanstack/react-query'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { submitLiveLink } from '@/lib/api'
import { useLocale } from '@/lib/locale'

// TikTok, X, Instagram and Facebook offer no free search API, so their posts
// reach the globe as links someone pastes. The backend fetches a public oEmbed
// title where the platform has one; the note is where to say what and where.
export default function SubmitLinkDialog({ open, onOpenChange, onCreated }) {
  const { t } = useLocale()
  const [url, setUrl] = useState('')
  const [title, setTitle] = useState('')
  const [note, setNote] = useState('')
  const submit = useMutation({
    mutationFn: submitLiveLink,
    onSuccess: ({ find, created }) => {
      onCreated(find, created)
      setUrl('')
      setTitle('')
      setNote('')
      onOpenChange(false)
    },
  })
  return (
    <Dialog open={open} onOpenChange={(v) => { if (!v) submit.reset(); onOpenChange(v) }}>
      <DialogContent className="border-slate-700 bg-slate-950 text-slate-200 sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{t('live.submit.title')}</DialogTitle>
          <DialogDescription>{t('live.submit.description')}</DialogDescription>
        </DialogHeader>
        <form
          className="space-y-3"
          onSubmit={(e) => {
            e.preventDefault()
            submit.mutate({ url, title, note })
          }}
        >
          <label className="block space-y-1 text-sm">
            <span>{t('live.submit.url')}</span>
            <Input type="url" required value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://www.tiktok.com/@…/video/…" />
          </label>
          <label className="block space-y-1 text-sm">
            <span>{t('live.submit.titleField')}</span>
            <Input value={title} onChange={(e) => setTitle(e.target.value)} />
          </label>
          <label className="block space-y-1 text-sm">
            <span>{t('live.submit.note')}</span>
            <Textarea value={note} onChange={(e) => setNote(e.target.value)} placeholder={t('live.submit.notePlaceholder')} rows={3} />
          </label>
          {submit.isError ? <p role="alert" className="text-sm text-red-300">{submit.error.message}</p> : null}
          <DialogFooter>
            <Button type="button" variant="secondary" onClick={() => onOpenChange(false)}>{t('live.submit.cancel')}</Button>
            <Button type="submit" disabled={submit.isPending || !url}>
              {submit.isPending ? t('live.submit.adding') : t('live.submit.add')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
