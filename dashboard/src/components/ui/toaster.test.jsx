import React from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { Toaster } from './toaster'
import { toast } from './use-toast'
import { setLocale } from '@/lib/locale'

describe('notification dismissal', () => {
  const active = []
  const publish = (title) => {
    let notification
    act(() => { notification = toast({ title }) })
    active.push(notification)
    return notification
  }

  beforeEach(() => setLocale('en'))
  afterEach(() => {
    cleanup()
    for (const item of active.splice(0)) item.dismiss()
    setLocale('en')
  })

  it('dismisses only the selected notification with a named keyboard button', async () => {
    const user = userEvent.setup()
    render(<Toaster />)
    publish('First notification')
    publish('Second notification')
    const [second, first] = screen.getAllByRole('button', { name: 'Dismiss notification' })
    expect(second).toHaveAttribute('type', 'button')
    second.focus()
    await user.keyboard('{Enter}')
    expect(screen.queryByText('Second notification')).not.toBeInTheDocument()
    expect(screen.getByText('First notification')).toBeInTheDocument()
    expect(first).toBeInTheDocument()
  })

  it('supports pointer dismissal in Spanish and subsequent notifications', async () => {
    const user = userEvent.setup()
    setLocale('es')
    render(<Toaster />)
    publish('Aviso de prueba')
    await user.click(screen.getByRole('button', { name: 'Cerrar notificación' }))
    expect(screen.queryByText('Aviso de prueba')).not.toBeInTheDocument()
    publish('Otro aviso')
    expect(screen.getByText('Otro aviso')).toBeInTheDocument()
  })

  it('removes programmatically dismissed notifications from the DOM and does not submit a surrounding form', async () => {
    const user = userEvent.setup()
    const onSubmit = vi.fn((event) => event.preventDefault())
    render(<form onSubmit={onSubmit}><Toaster /></form>)
    const notification = publish('Dismiss by API')
    act(() => notification.dismiss())
    expect(screen.queryByText('Dismiss by API')).not.toBeInTheDocument()
    publish('Dismiss without submit')
    await user.click(screen.getByRole('button', { name: 'Dismiss notification' }))
    expect(onSubmit).not.toHaveBeenCalled()
  })
})
