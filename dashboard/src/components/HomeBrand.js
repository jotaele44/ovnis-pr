import { createElement } from 'react'

export default function HomeBrand({ brandMark, label, onHome }) {
  return createElement('button', {
    type: 'button', 'data-prii-home': '', 'aria-label': label, title: label,
    className: 'inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-md cursor-pointer focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-current',
    onClick: onHome,
  }, createElement('img', { src: brandMark, alt: '', 'aria-hidden': true, className: 'h-6 w-6 shrink-0 rounded-md' }))
}
