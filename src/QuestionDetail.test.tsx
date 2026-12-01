import { useState } from 'react'
import { cleanup, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import App from './App'
import { QuestionDetail } from './QuestionDetail'
import { questionEntries, timestampDay } from './lib/question'
import * as api from './lib/api'
import type { CleanupEntry, CleanupWorkspace } from './lib/api'

const { signOut, expire } = vi.hoisted(() => ({ signOut: vi.fn(), expire: vi.fn() }))
vi.mock('./auth/useAuth', () => ({
  useAuth: () => ({ session: { user: { id: 1, username: 'owner' }, csrfToken: 'csrf' }, signOut, expire }),
}))

function fixture(): CleanupWorkspace {
  const question: CleanupEntry = {
    id: 'q1', kind: 'question', parent: '', text: 'Full question\nSecond line', day: '2026-03-07',
    sentAt: '2026-03-08T04:30:00+00:00', excluded: false, favorite: true, tags: ['t1', 't2'],
  }
  return {
    revision: 3, timezone: 'America/Toronto', start: '2026-03-07', end: '2026-03-09',
    missingDays: [], multipleDays: {}, duplicateQuestionCount: 0, exports: [],
    tags: [
      { id: 't1', name: 'Ideas', description: '', questionCount: 2 },
      { id: 't2', name: 'Family', description: '', questionCount: 1 },
    ],
    entries: [
      question,
      { ...question, id: 'q2', text: 'Another question', favorite: false, tags: [] },
      { ...question, id: 'q3', text: 'Third question', tags: ['t1'] },
      { ...question, id: 'a1', kind: 'answer', parent: 'q1', text: 'Full answer', favorite: false, tags: [] },
      { ...question, id: 'a2', kind: 'answer', text: 'Unmatched answer', favorite: false, tags: [] },
      { ...question, id: 'a3', kind: 'answer', parent: 'q1', text: 'Excluded answer', excluded: true, favorite: false, tags: [] },
    ],
    messages: [{
      id: 'raw1', entry: 'q1', namespace: 'fixture', sourceId: 'original-1', issues: ['review_flag'],
      original: { text: 'Untouched original', timestamp: question.sentAt, is_from_me: true },
      excluded: false, media: [],
    }],
    attachments: [{
      id: 'file1', entry: 'q1', source: 'raw1', name: 'notes.txt', byteSize: 12,
      url: '/api/cleanup/attachments/file1/',
    }],
  }
}

function detail(id = 'q1') {
  const accept = vi.fn()
  const stateChange = vi.fn()
  function Host() {
    const [workspace, setWorkspace] = useState(fixture)
    return <QuestionDetail id={id} workspace={workspace} onStateChange={stateChange} onBack={vi.fn()}
      onAccept={next => { accept(next); setWorkspace(next) }} />
  }
  render(<Host />)
  return { accept, stateChange }
}

function app(initial = fixture(), status = 200) {
  const state = structuredClone(initial)
  const writes: Record<string, unknown>[] = []
  vi.stubGlobal('fetch', vi.fn(async (_url: string, init?: RequestInit) => {
    if (init?.method === 'POST') {
      const body = JSON.parse(String(init.body)) as Record<string, unknown>
      writes.push(body)
      if (status !== 200) return new Response(JSON.stringify({ error: 'Changed in another tab. Reload before saving.' }), { status })
      const entry = state.entries.find(item => item.id === body.id)
      state.revision++
      if (entry && body.action === 'favorite') entry.favorite = body.favorite === true
      if (entry && body.action === 'tag-add') {
        let tag = state.tags.find(tag => tag.id === body.tag || tag.name.toLowerCase() === String(body.name).trim().toLowerCase())
        if (!tag) {
          tag = { id: 'new-tag', name: String(body.name).trim(), description: '', questionCount: 0 }
          state.tags.push(tag)
        }
        if (!entry.tags.includes(tag.id)) entry.tags.push(tag.id)
      }
      if (entry && body.action === 'tag-remove') entry.tags = entry.tags.filter(tag => tag !== body.tag)
    }
    return new Response(JSON.stringify(state))
  }))
  render(<App />)
  return { writes, state }
}

afterEach(() => {
  cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals()
  signOut.mockReset(); expire.mockReset()
  window.history.replaceState(null, '', '/')
})

describe('question detail editor', () => {
  it('opens map detail routes, guards drafts, and retains filters, selection, and viewport on return', async () => {
    window.history.replaceState(null, '', '/#map')
    const workspace = fixture()
    workspace.tags.push({ id: 'private', name: ' PRIVATE ', description: 'Secret description', questionCount: 1 })
    workspace.entries.push({ ...workspace.entries[0]!, id: 'secret', text: 'Secret text', tags: ['private', 't1'] })
    app(workspace)
    const actions = userEvent.setup()
    await screen.findByRole('heading', { name: 'Question Map' })
    expect(screen.queryByText(/Secret text|Secret description/)).toBeNull()
    await actions.type(screen.getByLabelText('Search question text'), 'Full')
    await actions.click(screen.getByRole('button', { name: 'Zoom in' }))
    const links = screen.getByRole('region', { name: 'Map question links' })
    await actions.click(within(links).getByRole('link', { name: /Full question/ }))
    expect(window.location.hash).toBe('#map/questions/q1')
    await actions.click(screen.getByRole('button', { name: 'Edit' }))
    await actions.type(within(screen.getByRole('article', { name: 'Question' })).getByLabelText('Text'), ' changed')
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false)
    await actions.click(screen.getByRole('button', { name: 'Back to map' }))
    expect(confirm).toHaveBeenCalled()
    expect(screen.getByRole('button', { name: 'Save' })).toBeTruthy()
    confirm.mockReturnValue(true)
    await actions.click(screen.getByRole('button', { name: 'Back to map' }))
    expect((screen.getByLabelText('Search question text') as HTMLInputElement).value).toBe('Full')
    expect(screen.getByText('140%')).toBeTruthy()
    await actions.click(screen.getByRole('button', { name: 'Co-occurrence' }))
    await actions.click(screen.getByRole('button', { name: /^Family \+ Ideas:/ }))
    await actions.click(within(screen.getByRole('region', { name: 'Map question links' })).getByRole('link', { name: /Full question/ }))
    window.history.back()
    await screen.findByRole('heading', { name: 'Questions tagged Family + Ideas' })
    window.history.forward()
    await screen.findByRole('button', { name: 'Back to map' })
  })

  it('supports direct map-origin question detail links', async () => {
    window.history.replaceState(null, '', '/#map/questions/q1')
    app()
    const actions = userEvent.setup()
    await screen.findByRole('heading', { name: 'Question details' })
    await actions.click(screen.getByRole('button', { name: 'Back to map' }))
    expect(window.location.hash).toBe('#map')
    expect(screen.getByRole('heading', { name: 'Question Map' })).toBeTruthy()
  })

  it('links Stats to parent details, protects drafts, and updates stats after saving', async () => {
    window.history.replaceState(null, '', '/#stats')
    const next = fixture()
    next.entries[0]!.text = 'Changed'
    vi.spyOn(api, 'saveQuestion').mockResolvedValue(next)
    app()
    const actions = userEvent.setup()
    await screen.findByRole('heading', { name: 'Collection stats' })
    await actions.click(screen.getAllByRole('link', { name: 'Full answer' })[0]!)
    expect(window.location.hash).toBe('#collection/questions/q1')
    await actions.click(screen.getByRole('button', { name: 'Edit' }))
    const text = within(screen.getByRole('article', { name: 'Question' })).getByLabelText('Text')
    await actions.clear(text)
    await actions.type(text, 'Changed')
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false)
    await actions.click(screen.getByRole('button', { name: 'Stats' }))
    expect(confirm).toHaveBeenCalled()
    expect(screen.getByRole('button', { name: 'Save' })).toBeTruthy()
    await actions.click(screen.getByRole('button', { name: 'Save' }))
    await screen.findByText('Question saved.')
    await actions.click(screen.getByRole('button', { name: 'Stats' }))
    expect(screen.getByText('Total: 5 words · Average: 1.7 words')).toBeTruthy()
    expect(screen.getByRole('heading', { name: 'Collection stats' })).toBeTruthy()
  })

  it('keeps the question first when its edited date sorts after its answers', () => {
    const workspace = fixture()
    const root = workspace.entries.shift()!
    root.sentAt = '2026-03-10T12:00:00Z'
    root.day = '2026-03-10'
    workspace.entries.push(root)
    expect(questionEntries(workspace, 'q1').map(entry => entry.id)).toEqual(['q1', 'a1', 'a3'])
  })
  it('shows all data and originals read-only, including excluded answers', () => {
    detail()
    expect(screen.getByText('Full question Second line', { exact: false })).toBeDefined()
    expect(screen.getByText('Full answer')).toBeDefined()
    expect(screen.getByText('His answer (excluded)')).toBeDefined()
    expect(screen.getByText('Untouched original')).toBeDefined()
    expect(screen.getByText(/review_flag/)).toBeDefined()
    expect(screen.getByText('Tags: Ideas, Family')).toBeDefined()
    expect(screen.getByRole('link', { name: 'Download notes.txt' })).toBeDefined()
    expect(screen.queryByRole('textbox')).toBeNull()
  })

  it('shows missing question links explicitly', () => {
    detail('missing')
    expect(screen.getByRole('alert').textContent).toContain('does not exist')
    expect(screen.queryByRole('button', { name: 'Edit' })).toBeNull()
  })

  it('stages text, tags, favorites, attachment moves and files until one Save', async () => {
    const save = vi.spyOn(api, 'saveQuestion').mockResolvedValue(fixture())
    const { stateChange } = detail()
    const actions = userEvent.setup()
    await actions.click(screen.getByRole('button', { name: 'Edit' }))
    expect(stateChange).toHaveBeenLastCalledWith(false, false)
    const question = within(screen.getByRole('article', { name: 'Question' }))
    await actions.type(question.getByLabelText('Text'), ' correction')
    await actions.click(screen.getByRole('checkbox', { name: 'Favorite question' }))
    await actions.type(screen.getByLabelText('New tag'), 'New topic')
    await actions.click(screen.getByRole('button', { name: 'Create and apply tag' }))
    await actions.click(question.getByRole('button', { name: 'Detach notes.txt' }))
    await actions.upload(question.getByLabelText('Upload files to this question'), new File(['image'], 'new.png', { type: 'image/png' }))
    expect(screen.getByText(/Pending upload: new.png/)).toBeDefined()
    expect(save).not.toHaveBeenCalled()
    await actions.click(screen.getByRole('button', { name: 'Save' }))
    await screen.findByText('Question saved.')
    expect(save).toHaveBeenCalledTimes(1)
    const [changes, csrf, files] = save.mock.calls[0]
    expect(changes).toEqual(expect.objectContaining({
      id: 'q1', revision: 3, favorite: false,
      tags: [{ id: 't1' }, { id: 't2' }, { name: 'New topic' }],
      attachments: [{ id: 'file1', entry: '' }], uploads: ['q1'],
    }))
    expect(changes.entries[0].text).toContain('correction')
    expect(csrf).toBe('csrf')
    expect(files[0].name).toBe('new.png')
    expect(screen.queryByText(/Pending upload/)).toBeNull()
  })

  it('confirms Discard and never persists discarded edits or new tags', async () => {
    const save = vi.spyOn(api, 'saveQuestion')
    detail()
    const actions = userEvent.setup()
    await actions.click(screen.getByRole('button', { name: 'Edit' }))
    await actions.type(screen.getByLabelText('New tag'), 'Discarded')
    await actions.click(screen.getByRole('button', { name: 'Create and apply tag' }))
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false)
    await actions.click(screen.getByRole('button', { name: 'Discard' }))
    expect(screen.getByRole('button', { name: 'Save' })).toBeDefined()
    confirm.mockReturnValue(true)
    await actions.click(screen.getByRole('button', { name: 'Discard' }))
    expect(screen.queryByText('Discarded')).toBeNull()
    expect(screen.getByRole('button', { name: 'Edit' })).toBeDefined()
    expect(save).not.toHaveBeenCalled()
  })

  it('edits linked answers and attaches unmatched answers in the same draft', async () => {
    const save = vi.spyOn(api, 'saveQuestion').mockResolvedValue(fixture())
    detail()
    const actions = userEvent.setup()
    await actions.click(screen.getByRole('button', { name: 'Edit' }))
    const answer = within(screen.getByRole('article', { name: 'Answer Full answer' }))
    await actions.type(answer.getByLabelText('Text'), ' corrected')
    await actions.selectOptions(answer.getByLabelText('Answer belongs to'), 'q2')
    const excluded = within(screen.getByRole('article', { name: 'Answer Excluded answer' }))
    await actions.click(excluded.getByRole('checkbox', { name: 'Include in collection' }))
    await actions.selectOptions(screen.getByLabelText('Attach unmatched answer'), 'a2')
    await actions.click(screen.getByRole('button', { name: 'Attach answer' }))
    expect(save).not.toHaveBeenCalled()
    await actions.click(screen.getByRole('button', { name: 'Save' }))
    expect(save.mock.calls[0][0].entries).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: 'a1', text: 'Full answer corrected', parent: 'q2' }),
      expect.objectContaining({ id: 'a2', parent: 'q1' }),
      expect.objectContaining({ id: 'a3', excluded: false }),
    ]))
  })

  it('creates a manual answer as part of the question edit save', async () => {
    const save = vi.spyOn(api, 'saveQuestion').mockResolvedValue(fixture())
    detail()
    const actions = userEvent.setup()
    await actions.click(screen.getByRole('button', { name: 'Edit' }))
    await actions.click(screen.getByRole('button', { name: 'Add new answer' }))
    const answer = within(screen.getByRole('article', { name: 'Answer draft-answer-1' }))
    await actions.type(answer.getByLabelText('Text'), 'A manually entered answer')
    await actions.click(screen.getByRole('button', { name: 'Save' }))
    await screen.findByText('Question saved.')
    expect(save).toHaveBeenCalledTimes(1)
    expect(save.mock.calls[0][0].newAnswers).toEqual([{
      id: 'draft-answer-1',
      text: 'A manually entered answer',
      day: '2026-03-07',
      sentAt: '2026-03-07T12:00:00+00:00',
    }])
    expect(save.mock.calls[0][0].entries.map(entry => entry.id)).not.toContain('draft-answer-1')
  })

  it('derives dates in the workspace timezone and rejects timestamps without an offset', async () => {
    const save = vi.spyOn(api, 'saveQuestion').mockResolvedValue(fixture())
    detail()
    const actions = userEvent.setup()
    await actions.click(screen.getByRole('button', { name: 'Edit' }))
    const question = within(screen.getByRole('article', { name: 'Question' }))
    const timestamp = question.getByLabelText('Sent timestamp (with timezone)')
    await actions.clear(timestamp)
    await actions.type(timestamp, '2026-03-08T07:30:00Z')
    expect((question.getByLabelText('Assigned date') as HTMLInputElement).value).toBe('2026-03-08')
    await actions.clear(timestamp)
    await actions.type(timestamp, '2026-03-08T07:30:00')
    await actions.click(screen.getByRole('button', { name: 'Save' }))
    expect(screen.getByRole('alert').textContent).toContain('timezone offset')
    expect(save).not.toHaveBeenCalled()
    expect(timestampDay('2026-03-08T04:30:00Z', 'America/Toronto')).toBe('2026-03-07')
    expect(timestampDay('2026-11-01T05:30:00Z', 'America/Toronto')).toBe('2026-11-01')
    expect(timestampDay('2026-11-01T06:30:00Z', 'America/Toronto')).toBe('2026-11-01')
  })

  it('retains the entire draft after a stale save and confirms reload', async () => {
    vi.spyOn(api, 'saveQuestion').mockRejectedValue(new api.ApiError('Changed in another tab.', 409))
    vi.spyOn(api, 'getCleanup').mockResolvedValue(fixture())
    detail()
    const actions = userEvent.setup()
    await actions.click(screen.getByRole('button', { name: 'Edit' }))
    const question = within(screen.getByRole('article', { name: 'Question' }))
    await actions.type(question.getByLabelText('Text'), ' unsaved')
    await actions.click(screen.getByRole('button', { name: 'Save' }))
    expect((await screen.findByRole('alert')).textContent).toContain('Changed in another tab.')
    expect((question.getByLabelText('Text') as HTMLTextAreaElement).value).toContain('unsaved')
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false)
    await actions.click(screen.getByRole('button', { name: 'Reload saved question' }))
    expect(api.getCleanup).not.toHaveBeenCalled()
    confirm.mockReturnValue(true)
    await actions.click(screen.getByRole('button', { name: 'Reload saved question' }))
    await screen.findByText('Saved question reloaded.')
    expect(screen.getByRole('button', { name: 'Edit' })).toBeDefined()
  })
})

describe('Collection and Favorites navigation and metadata', () => {
  it('opens a question link and preserves list filters when returning', async () => {
    app()
    const actions = userEvent.setup()
    await actions.type(await screen.findByLabelText('Search collection'), 'Full question')
    await actions.click(screen.getByRole('link', { name: /Full question/ }))
    expect(window.location.hash).toBe('#collection/questions/q1')
    expect(screen.getByRole('heading', { name: 'Question details' })).toBeDefined()
    await actions.click(screen.getByRole('button', { name: 'Back to list' }))
    expect((screen.getByLabelText('Search collection') as HTMLInputElement).value).toBe('Full question')
    expect(screen.queryByRole('link', { name: 'Another question' })).toBeNull()
  })

  it('loads direct detail URLs and Favorites routes', async () => {
    window.history.replaceState(null, '', '/#favorites/questions/q1')
    app()
    const actions = userEvent.setup()
    await screen.findByRole('heading', { name: 'Question details' })
    await actions.click(screen.getByRole('button', { name: 'Back to list' }))
    await screen.findByRole('heading', { name: 'Your favorites' })
    expect(window.location.hash).toBe('#favorites')
  })

  it('saves favorites immediately on cards and removes unfavorited Favorites cards', async () => {
    const { writes } = app()
    const actions = userEvent.setup()
    await actions.click(await screen.findByRole('button', { name: 'Add to favorites: Another question' }))
    await screen.findByRole('button', { name: 'Remove from favorites: Another question' })
    expect(writes[0]).toEqual({ action: 'favorite', id: 'q2', favorite: true, revision: 3 })
    await actions.click(screen.getByRole('button', { name: 'Favorites' }))
    await actions.click(screen.getByRole('button', { name: 'Remove from favorites: Another question' }))
    await waitFor(() => expect(screen.queryByRole('link', { name: 'Another question' })).toBeNull())
    expect(screen.queryByRole('heading', { name: 'Question details' })).toBeNull()
    expect(writes[1].revision).toBe(4)
  })

  it('applies and removes tags immediately but never saves while typing', async () => {
    const { writes } = app()
    const actions = userEvent.setup()
    const card = (await screen.findByRole('link', { name: 'Another question' })).closest('article')
    expect(card).not.toBeNull()
    const controls = within(card!)
    const tagButton = controls.getByRole('button', { name: 'Tags: Another question' })
    expect(tagButton.closest('.collection-card-actions')).not.toBeNull()
    expect(controls.getByRole('button', { name: 'Add to favorites: Another question' }).closest('.collection-card-actions')).not.toBeNull()
    expect(tagButton.getAttribute('aria-expanded')).toBe('false')
    await actions.click(tagButton)
    expect(tagButton.getAttribute('aria-expanded')).toBe('true')
    await actions.type(controls.getByLabelText('New tag'), 'New label')
    expect(writes).toHaveLength(0)
    await actions.click(controls.getByRole('button', { name: 'Create and apply tag' }))
    await controls.findByRole('button', { name: 'Remove tag New label' })
    expect(writes[0]).toEqual({ action: 'tag-add', id: 'q2', name: 'New label', revision: 3 })
    await actions.click(controls.getByRole('button', { name: 'Remove tag New label' }))
    await waitFor(() => expect(controls.queryByRole('button', { name: 'Remove tag New label' })).toBeNull())
    await actions.selectOptions(controls.getByLabelText('Apply existing tag'), 't1')
    await controls.findByRole('button', { name: 'Remove tag Ideas' })
    expect(screen.queryByRole('heading', { name: 'Question details' })).toBeNull()
  })

  it('matches all selected tags and combines search and unanswered filters', async () => {
    app()
    const actions = userEvent.setup()
    await screen.findByRole('heading', { name: 'Your collection' })
    await actions.click(screen.getByText('Filter by tags (match all selected)'))
    await actions.click(screen.getByRole('checkbox', { name: 'Ideas' }))
    expect(screen.getByRole('link', { name: /Full question/ })).toBeDefined()
    expect(screen.getByRole('link', { name: 'Third question' })).toBeDefined()
    await actions.click(screen.getByRole('checkbox', { name: 'Family' }))
    expect(screen.queryByRole('link', { name: 'Third question' })).toBeNull()
    await actions.click(screen.getByRole('checkbox', { name: 'Unanswered only' }))
    expect(screen.queryByRole('link', { name: /Full question/ })).toBeNull()
    await actions.click(screen.getByRole('checkbox', { name: 'Unanswered only' }))
    await actions.type(screen.getByLabelText('Search collection'), 'Third')
    expect(screen.queryByRole('link', { name: /question/ })).toBeNull()
  })

  it('keeps quick-action errors visible and preserves new tag input', async () => {
    const { writes } = app(fixture(), 409)
    const actions = userEvent.setup()
    const card = (await screen.findByRole('link', { name: 'Another question' })).closest('article')
    const controls = within(card!)
    await actions.click(controls.getByRole('button', { name: 'Tags: Another question' }))
    await actions.type(controls.getByLabelText('New tag'), 'Keep input')
    await actions.click(controls.getByRole('button', { name: 'Create and apply tag' }))
    expect((await screen.findByRole('alert')).textContent).toContain('Changed in another tab')
    expect((controls.getByLabelText('New tag') as HTMLInputElement).value).toBe('Keep input')
    expect(writes).toHaveLength(1)
  })

  it('warns on tab switches, sign-out and unload without losing a cancelled draft', async () => {
    app()
    const actions = userEvent.setup()
    await actions.click(await screen.findByRole('link', { name: /Full question/ }))
    await actions.click(screen.getByRole('button', { name: 'Edit' }))
    await actions.click(screen.getByRole('checkbox', { name: 'Favorite question' }))
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false)
    await actions.click(screen.getByRole('button', { name: 'Favorites' }))
    expect(screen.getByRole('button', { name: 'Discard' })).toBeDefined()
    await actions.click(screen.getByRole('button', { name: 'Sign out' }))
    expect(signOut).not.toHaveBeenCalled()
    const event = new Event('beforeunload', { cancelable: true })
    window.dispatchEvent(event)
    expect(event.defaultPrevented).toBe(true)
    confirm.mockReturnValue(true)
    await actions.click(screen.getByRole('button', { name: 'Favorites' }))
    await screen.findByRole('heading', { name: 'Your favorites' })
    expect(screen.queryByRole('button', { name: 'Discard' })).toBeNull()
  })

  it('cancels browser Back once and restores the detail route and draft', async () => {
    app()
    const actions = userEvent.setup()
    await actions.click(await screen.findByRole('link', { name: /Full question/ }))
    await actions.click(screen.getByRole('button', { name: 'Edit' }))
    await actions.click(screen.getByRole('checkbox', { name: 'Favorite question' }))
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false)
    window.history.back()
    await waitFor(() => expect(confirm).toHaveBeenCalledTimes(1))
    await waitFor(() => expect(window.location.hash).toBe('#collection/questions/q1'))
    expect(screen.getByRole('button', { name: 'Save' })).toBeDefined()
    confirm.mockReturnValue(true)
    window.history.back()
    await screen.findByRole('heading', { name: 'Your collection' })
  })

  it('disables navigation while a detail save is in flight', async () => {
    let finish: (value: CleanupWorkspace) => void = () => {}
    vi.spyOn(api, 'saveQuestion').mockImplementation(() => new Promise(resolve => { finish = resolve }))
    app()
    const actions = userEvent.setup()
    await actions.click(await screen.findByRole('link', { name: /Full question/ }))
    await actions.click(screen.getByRole('button', { name: 'Edit' }))
    await actions.click(screen.getByRole('checkbox', { name: 'Favorite question' }))
    await actions.click(screen.getByRole('button', { name: 'Save' }))
    for (const name of ['Collection', 'Favorites', 'Question Map', 'Cleanup', 'Sign out', 'Back to list', 'Discard']) {
      expect((screen.getByRole('button', { name }) as HTMLButtonElement).disabled).toBe(true)
    }
    finish(fixture())
    await screen.findByText('Question saved.')
    await waitFor(() => expect((screen.getByRole('button', { name: 'Favorites' }) as HTMLButtonElement).disabled).toBe(false))
  })
})
