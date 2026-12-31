import React from 'react'
import { describe, it, expect, beforeEach, vi } from 'vitest'
import { configure, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'

import Dashboard from '@/pages/Dashboard'
import { getCases } from '@/lib/api'
import { setLocale } from '@/lib/locale'

// The map needs WebGL, which jsdom does not have; these tests are about the case
// ledger beside it. The stub exposes one "pin" so a map selection can be made.
vi.mock('@/components/CaseMap', () => ({
  default: ({ onSelect }) => (
    <button type="button" onClick={() => onSelect?.({ case_id: 'PR-0002' })}>pin PR-0002</button>
  ),
}))
vi.mock('@/lib/api', () => ({
  getHealth: vi.fn(async () => ({ status: 'ok', master: 2, mapped: 2, unmapped: 0 })),
  getGeojson: vi.fn(async () => ({ type: 'FeatureCollection', features: [] })),
  getStats: vi.fn(async () => ({})),
  getCandidates: vi.fn(async () => []),
  getCases: vi.fn(),
}))

const CASES = [1, 2].map((i) => ({
  case_id: `PR-000${i}`,
  date_raw: `195${i}`,
  decade: '1950s',
  evidence_tier: 'T1',
  confidence: 'high',
  description: `Light over the coast number ${i}`,
  location: { string: 'Lajas, PR', lat: 18, lon: -67 },
  source_url: 'https://example.gov/doc',
  source_family: 'none',
}))

// These render the whole shell, and two of them drive a dialog open and shut. On
// a loaded runner that can pass the default 1 s wait and 5 s test limit.
vi.setConfig({ testTimeout: 20_000 })
configure({ asyncUtilTimeout: 10_000 })

const renderDashboard = () =>
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <Dashboard />
    </QueryClientProvider>,
  )

beforeEach(() => {
  setLocale('en')
  getCases.mockReset()
})

describe('Dashboard — case ledger states', () => {
  it('says it is checking while the cases load, not that there are none', async () => {
    getCases.mockReturnValue(new Promise(() => {}))
    renderDashboard()
    expect(await screen.findByText('Checking the local case ledger…')).toBeInTheDocument()
    expect(screen.queryByText('No cases found')).not.toBeInTheDocument()
  })

  it('says the records are unavailable when the request fails', async () => {
    getCases.mockRejectedValue(new Error('backend down'))
    renderDashboard()
    expect(await screen.findByText('Case records unavailable. No count is shown.')).toBeInTheDocument()
    expect(screen.queryByText('No cases found')).not.toBeInTheDocument()
  })

  it('treats a response that is not a list as unavailable, not as zero cases', async () => {
    getCases.mockResolvedValue({ detail: 'not a list' })
    renderDashboard()
    expect(await screen.findByText('Case records unavailable. No count is shown.')).toBeInTheDocument()
  })

  it('keeps the ordinary empty state for a ledger that really has no cases', async () => {
    getCases.mockResolvedValue([])
    renderDashboard()
    expect(await screen.findByText('No cases found')).toBeInTheDocument()
  })
})

describe('Dashboard — focus after the case detail closes', () => {
  beforeEach(() => getCases.mockResolvedValue(CASES))

  it('returns focus to the case button that opened it', async () => {
    const user = userEvent.setup()
    renderDashboard()
    const opener = await screen.findByRole('button', { name: 'Open case PR-0002' })
    // jsdom does no layout, so every element reports no boxes; the dashboard
    // reads that as "not visible" and would leave focus alone.
    opener.getClientRects = () => [{}]
    await user.click(opener)
    expect(await screen.findByRole('dialog')).toHaveTextContent('PR-0002 · 1952')

    await user.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(opener).toHaveFocus()
  })

  it('does not send focus to a stale ledger button when the case was opened from the map', async () => {
    const user = userEvent.setup()
    renderDashboard()
    const ledgerButton = await screen.findByRole('button', { name: 'Open case PR-0001' })
    ledgerButton.getClientRects = () => [{}]
    await user.click(ledgerButton)
    await screen.findByRole('dialog')
    await user.click(screen.getByRole('button', { name: 'pin PR-0002' }))
    expect(await screen.findByRole('dialog')).toHaveTextContent('PR-0002 · 1952')

    await user.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(ledgerButton).not.toHaveFocus()
  })
})
