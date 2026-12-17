import { useMemo } from 'react'
import { useLocale } from '@/lib/locale'

const KEYS = [
  'preview', 'details', 'close', 'overlapping', 'previous', 'next', 'choose', 'jump', 'jumpPlaceholder',
  'hideEmpty', 'raw', 'previews', 'sources', 'fields', 'noPreviews', 'noSources', 'noMatch', 'filterType',
  'allTypes', 'field', 'type', 'value', 'of', 'imagePreview', 'clickHint', 'openFull', 'untitled',
]
const TYPES = ['text', 'number', 'boolean', 'date', 'url', 'image', 'list', 'object', 'empty']

/** The pin information panel's strings in the current language. */
export function usePinLabels() {
  const { t } = useLocale()
  return useMemo(() => {
    const labels = Object.fromEntries(KEYS.map((key) => [key, t(`pin.${key}`)]))
    labels.types = Object.fromEntries(TYPES.map((type) => [type, t(`pin.type.${type}`)]))
    labels.label = t('pin.label')
    return labels
  }, [t])
}
