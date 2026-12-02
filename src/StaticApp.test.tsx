import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { StaticApp, StaticViewer } from './StaticApp'
import { parseStaticLibrary } from './lib/staticLibrary'
import type { StaticLibrary } from './lib/staticLibrary'

function fixture(): StaticLibrary {
  return {
    version: 1, exportedAt: '2026-03-10T12:00:00Z', timezone: 'America/Toronto',
    tags: [
      { id: 'travel', name: 'Travel', description: '' },
      { id: 'food', name: 'Food', description: '' },
    ],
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
  it('maps snapshot questions without API calls and preserves map state across details and history', async () => {
    window.history.replaceState(null, '', '/#view=map')
    const library = fixture()
    library.tags.push({ id: 'p', name: 'Private', description: 'Hidden description' })
    library.entries.push({ ...library.entries[0]!, id: 'secret', text: 'Secret question', tags: ['p', 'travel'] })
    const fetch = vi.fn()
    vi.stubGlobal('fetch', fetch)
    render(<StaticViewer library={library} />)
    const user = userEvent.setup()
    expect(screen.getByRole('heading', { name: 'Question Map' })).toBeTruthy()
    expect(screen.queryByRole('button', { name: /^Export PNG:/ })).toBeNull()
    expect(screen.getByRole('link', { name: 'Question Map' }).getAttribute('aria-current')).toBe('page')
    expect(screen.getByText('2 of 2 eligible questions')).toBeTruthy()
    expect(screen.queryByText(/Secret question|Hidden description/)).toBeNull()
    await user.type(screen.getByLabelText('Search question text'), 'First')
    await user.click(screen.getByRole('button', { name: 'Zoom in' }))
    await user.click(screen.getByRole('button', { name: 'Co-occurrence' }))
    await user.click(screen.getByRole('button', { name: /^Food \+ Travel:/ }))
    const link = screen.getByRole('link', { name: 'First question' })
    expect(link.getAttribute('href')).toBe('#view=map&question=q1')
    await user.click(link)
    await screen.findByRole('heading', { name: 'First question' })
    await user.click(screen.getByRole('link', { name: 'Back to map' }))
    await screen.findByRole('heading', { name: 'Questions tagged Food + Travel' })
    expect((screen.getByLabelText('Search question text') as HTMLInputElement).value).toBe('First')
    await user.click(screen.getByRole('button', { name: 'Network' }))
    expect(screen.getByText('140%')).toBeTruthy()
    await navigate('#view=map&question=q2')
    expect(screen.getByRole('heading', { name: 'Second question' })).toBeTruthy()
    expect(fetch).not.toHaveBeenCalled()
  })

  it('opens snapshot stats directly without API calls and links to Collection details', async () => {
    window.history.replaceState(null, '', '/#view=stats')
    const fetch = vi.fn()
    vi.stubGlobal('fetch', fetch)
    render(<StaticViewer library={fixture()} />)
    expect(screen.getByRole('heading', { name: 'Collection stats' })).toBeTruthy()
    expect(screen.queryByRole('button', { name: /^Export PNG:/ })).toBeNull()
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

  it('filters the static collection to questions without tags', async () => {
    const library = fixture()
    library.entries.push({ id: 'q3', kind: 'question', parent: '', text: 'Untagged question',
      day: '2026-03-09', sentAt: '2026-03-09T12:00:00Z', excluded: false, favorite: false, tags: [] })
    render(<StaticViewer library={library} />)
    const user = userEvent.setup()
    await user.click(screen.getByText('Filter by tags (match all selected)'))
    await user.click(screen.getByRole('checkbox', { name: 'Untagged only' }))
    expect(screen.getByRole('link', { name: 'Untagged question' })).toBeTruthy()
    expect(screen.queryByRole('link', { name: 'First question' })).toBeNull()
    expect(screen.queryByRole('link', { name: 'Second question' })).toBeNull()
  })

  it('sorts snapshot questions by date and question word count with separate list state', async () => {
    const library = fixture()
    library.entries[0]!.text = 'Tiny'
    library.entries[0]!.day = '2026-03-09'
    library.entries[1]!.text = 'A rather longer question'
    library.entries[1]!.day = '2026-03-07'
    library.entries[1]!.favorite = true
    library.entries.push({ id: 'q3', kind: 'question', parent: '', text: '😀 ...',
      day: '2026-03-08', sentAt: '2026-03-08T12:00:00Z', excluded: false, favorite: true, tags: [] })
    render(<StaticViewer library={library} />)
    const user = userEvent.setup()
    const questionOrder = () => screen.getAllByRole('link')
      .filter(link => link.classList.contains('question-detail-link')).map(link => link.textContent)
    const sort = screen.getByLabelText('Sort questions')
    expect(questionOrder()).toEqual(['A rather longer question', '😀 ...', 'Tiny'])
    expect((sort as HTMLSelectElement).value).toBe('date-oldest')

    await user.selectOptions(sort, 'length-shortest')
    expect(questionOrder()).toEqual(['😀 ...', 'Tiny', 'A rather longer question'])
    await user.selectOptions(sort, 'length-longest')
    expect(questionOrder()).toEqual(['A rather longer question', 'Tiny', '😀 ...'])

    await navigate('#view=favorites')
    expect((screen.getByLabelText('Sort questions') as HTMLSelectElement).value).toBe('date-oldest')
    expect(questionOrder()).toEqual(['A rather longer question', '😀 ...', 'Tiny'])
    await user.selectOptions(screen.getByLabelText('Sort questions'), 'date-newest')
    await navigate('#view=collection')
    expect((screen.getByLabelText('Sort questions') as HTMLSelectElement).value).toBe('length-longest')
    expect(questionOrder()).toEqual(['A rather longer question', 'Tiny', '😀 ...'])
  })

  it('hides Private-tagged stubs from lists, details and tag filters but counts them in stats', async () => {
    const library = fixture()
    library.tags.push({ id: 'p', name: 'Private', description: '' })
    library.entries.push({ ...library.entries[1]!, id: 'secret', text: '', favorite: false, tags: ['p'] })
    render(<StaticViewer library={library} />)
    const user = userEvent.setup()
    expect(screen.getByText('2 questions')).toBeTruthy()
    await user.click(screen.getByText('Filter by tags (match all selected)'))
    expect(screen.queryByLabelText('Private')).toBeNull()
    await navigate('#view=collection&question=secret')
    expect(screen.getByRole('alert').textContent).toContain('not in this published collection')
    await navigate('#view=stats')
    expect(screen.queryByRole('rowheader', { name: 'Private' })).toBeNull()
    await user.click(screen.getByRole('button', { name: /^2026-03-08: .*; 2 questions/ }))
    expect(screen.getByText('Private question')).toBeTruthy()
    expect(screen.queryByRole('link', { name: 'Attachment-only question' })).toBeNull()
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
    await userEvent.setup().selectOptions(screen.getByLabelText('Sort questions'), 'length-longest')
    expect(screen.getAllByRole('link', { name: 'First question' })).toHaveLength(50)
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
