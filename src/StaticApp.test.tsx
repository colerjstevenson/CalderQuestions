import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { StaticApp, StaticViewer } from './StaticApp'
import { parseStaticLibrary } from './lib/staticLibrary'
import type { StaticLibrary } from './lib/staticLibrary'

function fixture(): StaticLibrary {
  return {
    version: 1, exportedAt: '2026-03-10T12:00:00Z', timezone: 'America/Toronto',
    tags: [{ id: 'travel', name: 'Travel' }, { id: 'food', name: 'Food' }],
    entries: [
      { id: 'q1', kind: 'question', parent: '', text: 'First question', day: '2026-03-07',
        sentAt: '2026-03-07T12:00:00Z', excluded: false, favorite: true, tags: ['travel', 'food'] },
      { id: 'q2', kind: 'question', parent: '', text: 'Second question', day: '2026-03-08',
        sentAt: '2026-03-08T12:00:00Z', excluded: false, favorite: false, tags: ['travel'] },
      { id: 'a1', kind: 'answer', parent: 'q1', text: 'An interesting answer', day: '2026-03-07',
        sentAt: '2026-03-07T13:00:00Z', excluded: false, favorite: false, tags: [] },
    ],
    attachments: [{ id: 'f1', entry: 'a1', source: '', name: 'photo.png', byteSize: 4, url: 'media/abc.png' }],
  }
}

afterEach(() => {
  cleanup()
  window.history.replaceState(null, '', '/')
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

async function navigate(hash: string) {
  window.location.hash = hash
  fireEvent(window, new HashChangeEvent('hashchange'))
}

describe('static collection', () => {
  it('opens snapshot stats directly without API calls and links to Collection details', async () => {
    window.history.replaceState(null, '', '/#view=stats')
    const fetch = vi.fn()
    vi.stubGlobal('fetch', fetch)
    render(<StaticViewer library={fixture()} />)
    expect(screen.getByRole('heading', { name: 'Collection stats' })).toBeTruthy()
    expect(screen.getByRole('link', { name: 'Stats' }).getAttribute('aria-current')).toBe('page')
    expect(screen.getAllByRole('link', { name: 'An interesting answer' })[0]?.getAttribute('href')).toBe('#view=collection&question=q1')
    await navigate('#view=collection&question=q1')
    expect(screen.getByRole('heading', { name: 'First question' })).toBeTruthy()
    expect(fetch).not.toHaveBeenCalled()
  })

  it('shows collection, exported favorites, read-only detail, and downloadable files without API calls', async () => {
    const fetch = vi.fn()
    vi.stubGlobal('fetch', fetch)
    render(<StaticViewer library={fixture()} />)
    expect(screen.getAllByRole('link', { name: /question$/ })).toHaveLength(2)
    expect(screen.getByRole('link', { name: 'Download photo.png' }).getAttribute('download')).toBe('photo.png')
    await navigate('#view=favorites')
    expect(screen.queryByRole('link', { name: 'Second question' })).toBeNull()
    await navigate('#view=favorites&question=q1')
    expect(screen.getByRole('heading', { name: 'First question' })).toBeTruthy()
    expect(screen.getByText('An interesting answer')).toBeTruthy()
    expect(screen.getByRole('link', { name: 'Back to favorites' })).toBeTruthy()
    expect(screen.queryByRole('button', { name: /edit|sign|favorite|cleanup/i })).toBeNull()
    expect(screen.queryByRole('link', { name: 'Cleanup' })).toBeNull()
    expect(fetch).not.toHaveBeenCalled()
  })

  it('combines answer search, all-tags and unanswered filters and preserves list state across details and tabs', async () => {
    const user = userEvent.setup()
    render(<StaticViewer library={fixture()} />)
    await user.type(screen.getByLabelText('Search collection'), 'interesting')
    expect(screen.queryByRole('link', { name: 'Second question' })).toBeNull()
    await navigate('#view=collection&question=q1')
    await navigate('#view=collection')
    expect((screen.getByLabelText('Search collection') as HTMLInputElement).value).toBe('interesting')
    await navigate('#view=stats')
    expect(screen.getByRole('heading', { name: 'Collection stats' })).toBeTruthy()
    await navigate('#view=collection')
    expect((screen.getByLabelText('Search collection') as HTMLInputElement).value).toBe('interesting')
    await navigate('#view=favorites')
    expect((screen.getByLabelText('Search collection') as HTMLInputElement).value).toBe('')
    await navigate('#view=collection')
    await user.clear(screen.getByLabelText('Search collection'))
    await user.click(screen.getByText('Filter by tags (match all selected)'))
    await user.click(screen.getByLabelText('Travel'))
    await user.click(screen.getByLabelText('Food'))
    expect(screen.queryByRole('link', { name: 'Second question' })).toBeNull()
    await user.click(screen.getByLabelText('Unanswered only'))
    expect(screen.getByText('No questions match this view.')).toBeTruthy()
    await user.click(screen.getByLabelText('Food'))
    expect(screen.getByRole('link', { name: 'Second question' })).toBeTruthy()
  })

  it('supports direct links, unknown questions, empty collections and pagination', async () => {
    window.history.replaceState(null, '', '/#view=collection&question=missing')
    const library = fixture()
    const question = library.entries[0]!
    library.entries = Array.from({ length: 51 }, (_, index) => ({ ...question, id: `q${index}` }))
    render(<StaticViewer library={library} />)
    expect(screen.getByRole('alert').textContent).toContain('not in this published collection')
    await navigate('#view=collection&question=q1')
    expect(screen.getByRole('heading', { name: 'First question' })).toBeTruthy()
    await navigate('#view=collection')
    expect(screen.getAllByRole('link', { name: 'First question' })).toHaveLength(50)
    await userEvent.setup().click(screen.getByRole('button', { name: 'Show more questions' }))
    expect(screen.getAllByRole('link', { name: 'First question' })).toHaveLength(51)
    cleanup()
    render(<StaticViewer library={{ ...library, entries: [], attachments: [] }} />)
    expect(screen.getByText('No questions match this view.')).toBeTruthy()
  })

  it('loads only static JSON and reports failed requests with retry', async () => {
    const fetch = vi.fn().mockResolvedValueOnce(new Response('', { status: 404 }))
      .mockResolvedValueOnce(new Response(JSON.stringify(fixture())))
    vi.stubGlobal('fetch', fetch)
    render(<StaticApp />)
    expect((await screen.findByRole('alert')).textContent).toContain('404')
    await userEvent.setup().click(screen.getByRole('button', { name: 'Retry' }))
    await screen.findByRole('link', { name: 'First question' })
    expect(fetch).toHaveBeenCalledTimes(2)
    for (const [url] of fetch.mock.calls) expect(String(url)).toMatch(/\/library\.json$/)
  })

  it('resolves media below a Pages project path and rejects corrupt or unsafe exports', () => {
    const data = fixture()
    const base = 'https://example.test/CalderQuestions/'
    expect(parseStaticLibrary(data, base).attachments[0]?.url).toBe(`${base}media/abc.png`)
    for (const url of ['/api/private/', '../private', 'https://example.test/file', 'media/abc.html']) {
      expect(() => parseStaticLibrary({ ...data, attachments: [{ ...data.attachments[0], url }] }, base)).toThrow('Invalid static library')
    }
    expect(() => parseStaticLibrary({ ...data, timezone: 'not-a-zone' }, base)).toThrow()
    expect(() => parseStaticLibrary({ ...data, entries: [{ ...data.entries[0], excluded: true }] }, base)).toThrow()
    expect(() => parseStaticLibrary({ ...data, entries: [data.entries[2]] }, base)).toThrow()
    expect(() => parseStaticLibrary({ ...data, version: 2 }, base)).toThrow()
  })
})
