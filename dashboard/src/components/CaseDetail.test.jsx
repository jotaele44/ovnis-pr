import React from 'react';
import { describe, it, expect, vi } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';

const shell = vi.hoisted(() => ({ mobile: false }));
vi.mock('@/hooks/use-mobile', () => ({ useIsMobile: () => shell.mobile }));

import CaseDetail from '@/components/CaseDetail';
import { setLocale } from '@/lib/locale';

// The binding test for sourceUrl. src/lib/ovnis-format.test.js proves the
// allowlist rejects javascript: and friends; that says nothing about whether
// this component still routes through it. Dropping the sourceUrl() call and
// using c.source_url directly would leave every one of those lib assertions
// green while putting the rejected value straight into an href — which is the
// only place the rejection actually matters.

const baseCase = {
  case_id: 'PR-1975-003',
  date_raw: '4 March 1975',
  decade: '1970s',
  evidence_tier: 'T2',
  confidence: 'medium',
  description: 'Luz sobre el mar',
  location: { string: 'Cabo Rojo, PR', lat: 18.08, lon: -67.14 },
  reviewer_action: 'promoted',
  promoted_from: 'candidates',
  promoted_at: '2026-01-02T00:00:00Z',
  promoted_by: 'reviewer',
};

// Most tests are about the curated fields at the top. The full field list below
// them repeats every value, so those tests fold it away first.
const openCase = (over = {}, { allFields = false } = {}) => {
  const view = render(<CaseDetail case={{ ...baseCase, ...over }} />);
  if (!allFields) fireEvent.click(screen.getByRole('button', { name: 'Hide' }));
  return view;
};
const anchors = () => document.querySelectorAll('a[href]');

describe('CaseDetail — the source link is gated', () => {
  it('renders a real link for an https source', () => {
    openCase({ source_url: 'https://www.faa.gov/foia/123' });

    const link = screen.getByRole('link');
    expect(link).toHaveAttribute('href', 'https://www.faa.gov/foia/123');
    expect(link).toHaveAttribute('rel', expect.stringContaining('noopener'));
  });

  it.each([
    ['javascript:alert(1)'],
    ['data:text/html,<script>alert(1)</script>'],
    ['file:///etc/passwd'],
    ['El Mundo, 4 March 1975, p. 3'],
  ])('renders no anchor at all for %s', (source_url) => {
    // Not "renders a different class" — no href element may exist. This is the
    // assertion that a presence check would have missed.
    openCase({ source_url });

    expect(anchors()).toHaveLength(0);
    expect(screen.queryByRole('link')).not.toBeInTheDocument();
  });

  it('still shows the rejected value as text, so nothing is silently dropped', () => {
    // The record keeps its provenance visible; it just is not clickable.
    openCase({ source_url: 'El Mundo, 4 March 1975, p. 3' });

    expect(screen.getByText('El Mundo, 4 March 1975, p. 3')).toBeInTheDocument();
  });

  it('flags a case with no usable URL', () => {
    openCase({ source_url: 'javascript:alert(1)' });

    expect(screen.getByText('No URL')).toBeInTheDocument();
  });

  it('does not flag a case whose URL is usable', () => {
    openCase({ source_url: 'https://www.faa.gov/foia/123' });

    expect(screen.queryByText('No URL')).not.toBeInTheDocument();
  });

  it('labels the link from the citation rather than the raw URL', () => {
    openCase({
      source_url: 'https://www.faa.gov/foia/123',
      source_citation: 'FAA FOIA release 1975-003',
    });

    expect(screen.getByRole('link')).toHaveTextContent('FAA FOIA release 1975-003');
  });
});

describe('CaseDetail — the rest of the record', () => {
  it('renders the identifiers, location and description', () => {
    openCase({});

    expect(screen.getByText(/PR-1975-003/)).toBeInTheDocument();
    expect(screen.getByText(/Cabo Rojo, PR/)).toBeInTheDocument();
    expect(screen.getByText('Luz sobre el mar')).toBeInTheDocument();
  });

  it('marks a case that has no coordinates', () => {
    openCase({ location: { string: 'Unknown, PR' } });

    expect(screen.getByText(/no coordinates/)).toBeInTheDocument();
  });

  it('does not mark a case that has them', () => {
    openCase({});

    expect(screen.queryByText(/no coordinates/)).not.toBeInTheDocument();
  });

  it('shows an agency badge only when a family is present', () => {
    const { unmount } = openCase({ source_family: 'USAF' });
    expect(screen.getByText('Agency involvement')).toBeInTheDocument();
    unmount();

    openCase({ source_family: 'none' });
    expect(screen.queryByText('Agency involvement')).not.toBeInTheDocument();
  });

  it('suppresses the English gloss when it duplicates the original', () => {
    const { unmount } = openCase({ description_en: 'Luz sobre el mar' });
    expect(screen.getAllByText('Luz sobre el mar')).toHaveLength(1);
    unmount();

    openCase({ description_en: 'Light over the sea' });
    expect(screen.getByText('Light over the sea')).toBeInTheDocument();
  });

  it('shows contradictions only when the record has them', () => {
    const { unmount } = openCase({ contradictions_or_gaps: 'Witness count disputed' });
    expect(screen.getByText('Witness count disputed')).toBeInTheDocument();
    unmount();

    openCase({ contradictions_or_gaps: '' });
    expect(screen.queryByText('Contradictions / gaps')).not.toBeInTheDocument();
  });

  it('renders an em dash rather than "undefined" for missing fields', () => {
    openCase({});

    expect(screen.getAllByText('—').length).toBeGreaterThan(0);
  });

  it('renders nothing when there is no case to show', () => {
    render(<CaseDetail case={null} />);

    expect(screen.queryByText(/PR-1975-003/)).not.toBeInTheDocument();
  });
});

// The map fills the window behind the record (thehub-pr ADR 0020). On desktop the
// record is an inspector beside it, so nothing may dim or lock the page; on a
// phone it stays a modal bottom sheet.
// Clicking a map pin opens this panel, so it carries the whole record: every
// field with its data type, the source fields and the content previews.
describe('CaseDetail — selected fields of the record', () => {
  it('lists selected fields with their types', () => {
    openCase({ source_url: 'https://www.faa.gov/foia/123' }, { allFields: true });

    const all = screen.getByRole('region', { name: 'Selected record fields' });
    expect(within(all).getByText('case_id')).toBeInTheDocument();
    expect(within(all).queryByText('promoted_by')).not.toBeInTheDocument();
    expect(within(all).getByRole('heading', { name: /Content previews/ })).toBeInTheDocument();
  });

  it('never turns a rejected source into a link there either', () => {
    openCase({ source_url: 'javascript:alert(1)' }, { allFields: true });

    expect(anchors()).toHaveLength(0);
    expect(within(screen.getByRole('region', { name: 'Selected record fields' })).queryByText('javascript:alert(1)')).not.toBeInTheDocument();
  });

  it('folds the list away and back', () => {
    openCase({}, { allFields: true });

    fireEvent.click(screen.getByRole('button', { name: 'Hide' }));
    expect(screen.queryByRole('table')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Show' }));
    expect(screen.getByRole('table')).toBeInTheDocument();
  });
});

describe('CaseDetail — inspector on desktop, sheet on a phone', () => {
  const dimmer = () => document.querySelector('[data-state="open"].bg-black\\/80');

  it('does not dim or lock the page on desktop, and starts below the header', () => {
    shell.mobile = false;
    openCase();
    const dialog = screen.getByRole('dialog');
    expect(dimmer()).toBeNull();
    expect(document.body.style.pointerEvents).not.toBe('none');
    expect(dialog.style.top).toContain('--header-h');
    expect(dialog.className).toContain('right-0');
  });

  it('is a modal bottom sheet on a phone', () => {
    shell.mobile = true;
    try {
      openCase();
      expect(dimmer()).not.toBeNull();
      expect(screen.getByRole('dialog').className).toContain('bottom-0');
      expect(screen.getByRole('dialog').style.top).toBe('');
    } finally {
      shell.mobile = false;
    }
  });
});

describe('CaseDetail — source metadata availability without source disclosure', () => {
  it('distinguishes missing source metadata from recorded metadata', () => {
    openCase({ source_ref: null, source_hash: null });
    const provenance = screen.getByRole('region', { name: 'Source metadata' });
    expect(within(provenance).getAllByText('Not supplied')).toHaveLength(2);
  });

  it('reports shape only without exposing an unadjudicated reference or digest', () => {
    const source_ref = 'archive/private/fixture-locator';
    const source_hash = 'a'.repeat(64);
    openCase({ source_ref, source_hash }, { allFields: true });
    const provenance = screen.getByRole('region', { name: 'Source metadata' });
    expect(within(provenance).getByText('Recorded; content not shown')).toBeVisible();
    expect(within(provenance).getByText('SHA-256 format recorded; bytes not verified')).toBeVisible();
    expect(screen.queryByText(source_ref)).not.toBeInTheDocument();
    expect(screen.queryByText(source_hash)).not.toBeInTheDocument();
  });

  it.each([
    [{ internal: 'hidden' }, 'not-a-digest'],
    ['  ', ['hidden']],
    [1, 'a'.repeat(63)],
  ])('rejects malformed reference and digest metadata', (source_ref, source_hash) => {
    openCase({ source_ref, source_hash });
    const provenance = screen.getByRole('region', { name: 'Source metadata' });
    expect(within(provenance).getAllByText('Malformed or unrecognized')).toHaveLength(2);
  });
});

it('presents source availability in Spanish without exposing raw values', () => {
  setLocale('es');
  try {
    const { unmount } = render(<CaseDetail case={{ ...baseCase, source_ref: 'fixture/hidden', source_hash: 'a'.repeat(64) }} />);
    const provenance = screen.getByRole('region', { name: 'Metadatos de la fuente' });
    expect(within(provenance).getByText('Registrada; contenido no mostrado')).toBeVisible();
    expect(within(provenance).getByText('Formato SHA-256 registrado; bytes no verificados')).toBeVisible();
    expect(screen.queryByText('fixture/hidden')).not.toBeInTheDocument();
    unmount();
  } finally {
    setLocale('en');
  }
});
