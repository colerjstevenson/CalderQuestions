import { cleanup, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { Cleanup } from './Cleanup'
import type { CleanupWorkspace } from './lib/api'
import * as api from './lib/api'

const { expire } = vi.hoisted(() => ({ expire: vi.fn() }))
vi.mock('./auth/useAuth', () => ({
  useAuth: () => ({ session: { csrfToken: 'fixture-csrf' }, expire }),
}))

function fixture(): CleanupWorkspace {
  return {
    revision: 3, timezone: 'America/Toronto', start: '2026-03-07', end: '2026-03-09',
    missingDays: ['2026-03-08'], multipleDays: {}, duplicateQuestionCount: 0,
    exports: ['fixture-export'], attachments: [], tags: [],
    entries: [
      { id: 'q1', kind: 'question', parent: '', text: 'First question', day: '2026-03-07', sentAt: '2026-03-08T04:30:00Z', excluded: false, favorite: false, tags: [] },
      { id: 'q2', kind: 'question', parent: '', text: 'Second question', day: '2026-03-09', sentAt: '2026-03-09T14:00:00Z', excluded: false, favorite: false, tags: [] },
      { id: 'a1', kind: 'answer', parent: 'q1', text: 'Original answer', day: '2026-03-08', sentAt: '2026-03-08T08:30:00Z', excluded: false, favorite: false, tags: [] },
    ],
    messages: [
      { id: 'm1', sourceId: '1', namespace: 'fixture', entry: 'q1', original: { text: 'Original question', timestamp: '2026-03-08T04:30:00Z', is_from_me: true }, issues: [], excluded: false, media: [] },
      { id: 'm2', sourceId: '2', namespace: 'fixture', entry: '', original: { text: 'Missed follow-up', timestamp: '2026-03-08T05:30:00Z', is_from_me: false }, issues: ['nonstandard_message'], excluded: false, media: [] },
    ],
  }
}

function setup(status = 200, initialState = fixture(), view: 'collection' | 'cleanup' = 'cleanup') {
  const state = structuredClone(initialState)
  const writes: Record<string, unknown>[] = []
  vi.stubGlobal('fetch', vi.fn(async (_url: string, init?: RequestInit) => {
    if (init?.method === 'POST') {
      const body = JSON.parse(String(init.body)) as Record<string, unknown>
      writes.push(body)
      expect(init.headers).toEqual(expect.objectContaining({ 'X-CSRFToken': 'fixture-csrf' }))
      if (status === 200) {
        state.revision += 1
        if (body.action === 'pair' || body.action === 'edit') {
          const entry = state.entries.find(item => item.id === body.id)
          if (entry && typeof body.parent === 'string') entry.parent = body.parent
          if (entry && typeof body.text === 'string') entry.text = body.text
        }
        if (body.action === 'entry-exclude' && typeof body.id === 'string'
          && typeof body.excluded === 'boolean') {
          const entry = state.entries.find(item => item.id === body.id)
          if (entry) entry.excluded = body.excluded
        }
        if (body.action === 'unpair-all' || body.action === 'reset-originals') {
          for (const entry of state.entries) if (entry.kind === 'answer') entry.parent = ''
        }
        if (body.action === 'attachment-assign' && typeof body.target === 'string') {
          const item = state.attachments.find(item => item.id === body.id)
          if (item) item.entry = body.target
        }
      }
      return new Response(JSON.stringify(status === 200 ? state
        : { error: 'Changed in another tab. Reload before saving.' }), { status })
    }
    return new Response(JSON.stringify(state))
  }))
  render(<Cleanup view={view} />)
  return writes
}

afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks() })

describe('cleanup workspace', () => {
  it('opens a new question form at the earliest missing date from Collection', async () => {
    const state = fixture()
    state.tags = [{ id: 'existing', name: 'Existing', description: '', questionCount: 1 }]
    const writes = setup(200, state, 'collection')
    const actions = userEvent.setup()
    await screen.findByRole('heading', { name: 'Your collection' })
    await actions.click(screen.getByRole('button', { name: 'Add question' }))
    expect((screen.getByLabelText('Question date') as HTMLInputElement).value).toBe('2026-03-08')
    await actions.clear(screen.getByLabelText('Question date'))
    await actions.type(screen.getByLabelText('Question date'), '2026-03-11')
    await actions.type(screen.getByLabelText('Question text'), 'A question added from Collection')
    const newQuestion = within(screen.getByRole('heading', { name: 'New question' }).parentElement!)
    await actions.selectOptions(newQuestion.getByLabelText('Apply existing tag'), 'existing')
    await actions.type(newQuestion.getByLabelText('New tag'), 'New topic')
    await actions.click(newQuestion.getByRole('button', { name: 'Create and apply tag' }))
    await actions.click(screen.getByRole('button', { name: 'Save question' }))
    await screen.findByText('Question created.')
    expect(writes[0]).toEqual(expect.objectContaining({
      action: 'create',
      kind: 'question',
      day: '2026-03-11',
      sentAt: '2026-03-11T12:00:00+00:00',
      text: 'A question added from Collection',
      tags: [{ id: 'existing' }, { name: 'New topic' }],
      revision: 3,
    }))
  })

  it('defaults new Collection questions to the day after the latest question when there are no gaps', async () => {
    const state = fixture()
    state.missingDays = []
    setup(200, state, 'collection')
    const actions = userEvent.setup()
    await screen.findByRole('heading', { name: 'Your collection' })
    await actions.click(screen.getByRole('button', { name: 'Add question' }))
    expect((screen.getByLabelText('Question date') as HTMLInputElement).value).toBe('2026-03-10')
  })

  it('adds an answer to the first unanswered question after the latest answer or another choice', async () => {
    const state = fixture()
    state.entries.push({
      ...state.entries[0]!, id: 'q3', text: 'Question after the last answer', day: '2026-03-08',
      sentAt: '2026-03-08T10:00:00Z',
    })
    state.entries.push({
      ...state.entries[0]!, id: 'q4', text: 'A different unanswered question', day: '2026-03-08',
      sentAt: '2026-03-08T11:00:00Z',
    })
    const writes = setup(200, state, 'collection')
    const actions = userEvent.setup()
    await screen.findByRole('heading', { name: 'Your collection' })
    await actions.click(screen.getByRole('button', { name: 'Add answer' }))
    const question = screen.getByLabelText('Answer belongs to') as HTMLSelectElement
    expect(question.value).toBe('q3')
    expect((screen.getByLabelText('Answer date') as HTMLInputElement).value).toBe('2026-03-08')
    await actions.type(screen.getByLabelText('Search unanswered questions'), 'Second')
    expect(within(question).getByRole('option', { name: /Second question/ })).toBeDefined()
    expect(within(question).queryByRole('option', { name: /different unanswered/ })).toBeNull()
    expect(within(question).getByRole('option', { name: /Question after the last answer/ })).toBeDefined()
    await actions.selectOptions(question, 'q2')
    expect((screen.getByLabelText('Answer date') as HTMLInputElement).value).toBe('2026-03-09')
    await actions.clear(screen.getByLabelText('Answer date'))
    await actions.type(screen.getByLabelText('Answer date'), '2026-03-10')
    await actions.type(screen.getByLabelText('Answer text'), 'Answer for the selected question')
    await actions.click(screen.getByRole('button', { name: 'Save answer' }))
    await screen.findByText('Answer created.')
    expect(writes[0]).toEqual(expect.objectContaining({
      action: 'create',
      kind: 'answer',
      parent: 'q2',
      day: '2026-03-10',
      sentAt: '2026-03-10T12:00:00+00:00',
      text: 'Answer for the selected question',
      revision: 3,
    }))
  })

  it('falls back to the earliest unanswered question when none follows the latest answer', async () => {
    const state = fixture()
    state.entries.find(entry => entry.id === 'a1')!.sentAt = '2026-03-10T10:00:00Z'
    state.entries.push({
      ...state.entries[0]!, id: 'q3', text: 'Earlier unanswered question', day: '2026-03-08',
      sentAt: '2026-03-08T05:30:00Z',
    })
    setup(200, state, 'collection')
    const actions = userEvent.setup()
    await screen.findByRole('heading', { name: 'Your collection' })
    await actions.click(screen.getByRole('button', { name: 'Add answer' }))
    expect((screen.getByLabelText('Answer belongs to') as HTMLSelectElement).value).toBe('q3')
  })

  it('disables adding an answer from Collection when every active question is answered', async () => {
    const state = fixture()
    state.entries.push({
      ...state.entries[2]!, id: 'a2', parent: 'q2', text: 'Answer for second question',
    })
    setup(200, state, 'collection')
    await screen.findByRole('heading', { name: 'Your collection' })
    expect((screen.getByRole('button', { name: 'Add answer' }) as HTMLButtonElement).disabled).toBe(true)
  })

  it('creates a question on a missing day and submits the actual date and revision', async () => {
    const writes = setup()
    const actions = userEvent.setup()
    await screen.findByRole('heading', { name: 'Questions' })
    await actions.click(screen.getByText('Daily coverage & settings'))
    await actions.click(screen.getByText('Missing days (1)'))
    await actions.click(screen.getByRole('button', { name: 'Add question for 2026-03-08' }))
    expect((screen.getByLabelText('Question / entry date') as HTMLInputElement).value).toBe('2026-03-08')
    await actions.type(screen.getByLabelText('Cleaned text'), 'Recovered daily question')
    await actions.click(screen.getByRole('button', { name: 'Save question' }))
    await screen.findByRole('status')
    expect(writes[0]).toEqual(expect.objectContaining({
      action: 'create', kind: 'question', day: '2026-03-08', revision: 3,
      text: 'Recovered daily question',
    }))
  })

  it('shows and opens the nearest questions around each missing day', async () => {
    setup()
    const actions = userEvent.setup()
    await screen.findByRole('heading', { name: 'Questions' })
    await actions.click(screen.getByText('Daily coverage & settings'))
    await actions.click(screen.getByText('Missing days (1)'))

    expect(screen.getByRole('button', {
      name: 'Review next question from 2026-03-09 near missing day 2026-03-08',
    })).toBeDefined()
    await actions.click(screen.getByRole('button', {
      name: 'Review previous question from 2026-03-07 near missing day 2026-03-08',
    }))
    expect(await screen.findByRole('heading', { name: 'Review question' })).toBeDefined()
  })

  it('moves an answer to a different question without modifying source text', async () => {
    const writes = setup()
    const actions = userEvent.setup()
    await actions.click(await screen.findByRole('button', { name: /2026-03-07.*First question/ }))
    await actions.click(screen.getByRole('button', { name: 'Original answer' }))
    await actions.click(screen.getByRole('button', { name: 'Edit answer' }))
    await actions.selectOptions(screen.getByLabelText('Answer belongs to'), 'q2')
    await actions.click(screen.getByRole('button', { name: 'Save answer' }))
    await screen.findByRole('status')
    expect(writes[0]).toEqual(expect.objectContaining({
      action: 'edit', id: 'a1', parent: 'q2', text: 'Original answer',
    }))
  })

  it('keeps his messages in the answer queue and only allows creating answers', async () => {
    const writes = setup()
    const actions = userEvent.setup()
    await actions.click(await screen.findByRole('button', { name: /2026-03-07.*First question/ }))
    await actions.click(screen.getByText('Original message tools'))
    await actions.selectOptions(screen.getByLabelText('Show sources'), 'unassigned')
    await actions.click(screen.getByRole('checkbox', { name: '#2 · His answer' }))
    expect((screen.getByRole('button', { name: 'New question from selected' }) as HTMLButtonElement).disabled).toBe(true)
    await actions.click(screen.getByRole('button', { name: 'New answer from selected' }))
    await screen.findByRole('status')
    expect(writes[0]).toEqual(expect.objectContaining({ action: 'group', ids: ['m2'], kind: 'answer', parent: 'q1' }))
    expect(screen.getByText('Missed follow-up')).toBeDefined()
  })

  it('blocks regrouping while text is unsaved and surfaces stale-save failures', async () => {
    const writes = setup(409)
    const actions = userEvent.setup()
    await actions.click(await screen.findByRole('button', { name: /2026-03-07.*First question/ }))
    await actions.click(screen.getByRole('button', { name: 'Edit question' }))
    await actions.type(screen.getByLabelText('Cleaned text'), ' correction')
    await actions.click(screen.getByText('Original message tools'))
    expect((screen.getByRole('button', { name: 'New question from selected' }) as HTMLButtonElement).disabled).toBe(true)
    await actions.click(screen.getByRole('button', { name: 'Save question' }))
    expect((await screen.findByRole('alert')).textContent).toContain('Changed in another tab')
    expect((screen.getByLabelText('Cleaned text') as HTMLTextAreaElement).value).toBe('First question correction')
    expect(writes[0].revision).toBe(3)
  })

  it('opens the editor when copying originals into cleaned text', async () => {
    setup()
    const actions = userEvent.setup()
    await actions.click(await screen.findByRole('button', { name: /2026-03-07.*First question/ }))
    await actions.click(screen.getByText('Original messages (1)'))
    await actions.click(screen.getByRole('button', { name: 'Copy active originals into text' }))
    expect((screen.getByLabelText('Cleaned text') as HTMLTextAreaElement).value).toBe('Original question')
    expect((screen.getByRole('button', { name: 'Save question' }) as HTMLButtonElement).disabled).toBe(false)
  })

  it('imports the explicitly selected local export', async () => {
    const writes = setup()
    const actions = userEvent.setup()
    await screen.findByRole('heading', { name: 'Questions' })
    await actions.click(screen.getByText('Import a local export'))
    await actions.selectOptions(screen.getByLabelText('Export folder'), 'fixture-export')
    await actions.click(screen.getByRole('button', { name: 'Import into workspace' }))
    expect((await screen.findByRole('status')).textContent).toContain('Export imported')
    expect(writes[0]).toEqual({ action: 'import', export: 'fixture-export', revision: 3 })
  })

  it('confirms and submits permanent removal of duplicate questions', async () => {
    const state = fixture()
    state.duplicateQuestionCount = 1
    const writes = setup(200, state)
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true)
    const actions = userEvent.setup()
    await actions.click(await screen.findByText('Duplicate question tools'))
    await actions.click(screen.getByRole('button', { name: 'Remove duplicates (1)' }))
    expect(confirm).toHaveBeenCalledWith(expect.stringContaining('This cannot be undone.'))
    expect(writes[0]).toEqual(expect.objectContaining({
      action: 'deduplicate-questions', revision: 3,
    }))
  })

  it('separates sender queues and clears hidden selections when switching', async () => {
    setup()
    const actions = userEvent.setup()
    await actions.click(await screen.findByText('Original message tools'))
    expect(screen.queryByText('Original question')).toBeNull()
    await actions.click(screen.getByRole('checkbox', { name: '#2 · His answer' }))
    await actions.selectOptions(screen.getByLabelText('Message type'), 'question')
    await actions.selectOptions(screen.getByLabelText('Show sources'), 'all')
    expect(screen.queryByText('Missed follow-up')).toBeNull()
    expect(screen.getByText('0 selected')).toBeDefined()
    await actions.click(screen.getByRole('checkbox', { name: '#1 · Your question' }))
    expect((screen.getByRole('button', { name: 'New answer from selected' }) as HTMLButtonElement).disabled).toBe(true)
    expect((screen.getByRole('button', { name: 'New question from selected' }) as HTMLButtonElement).disabled).toBe(false)
  })

  it('previews explicit corrections and only submits selected answers', async () => {
    const state = fixture()
    state.replyCorrections = [{ id: 'a1', text: 'Original answer', question: 'q2', fromQuestion: 'q1' }]
    const writes = setup(200, state)
    const actions = userEvent.setup()
    await actions.click(await screen.findByText('Reply pairing suggestions'))
    await screen.findByText('Currently under: First question')
    expect(screen.getByText('Replies to: Second question')).toBeDefined()
    expect(writes).toEqual([])
    await actions.click(screen.getByRole('checkbox', { name: /Original answer/ }))
    await actions.click(screen.getByRole('button', { name: 'Apply selected reply corrections' }))
    await screen.findByRole('status')
    expect(writes[0]).toEqual({ action: 'apply-replies', ids: ['a1'], revision: 3 })
  })

  it('previews cleaned question-answer pairs and filters unanswered questions', async () => {
    const state = fixture()
    state.entries.push({ ...state.entries[0], id: 'excluded', text: 'Excluded question', excluded: true })
    state.entries.push({ ...state.entries[2], id: 'excluded-answer', text: 'Excluded answer', excluded: true })
    setup(200, state, 'collection')
    const actions = userEvent.setup()
    await screen.findByRole('heading', { name: 'Your collection' })
    expect(screen.getByText('First question')).toBeDefined()
    expect(screen.getByText('Original answer')).toBeDefined()
    const exportButton = screen.getByRole('button', { name: 'Export PNG: First question' })
    expect(exportButton.textContent).toBe('')
    expect(exportButton.querySelector('svg')).not.toBeNull()
    expect(exportButton.closest('.collection-card-heading')).not.toBeNull()
    expect(exportButton.getAttribute('title')).toBe('Export PNG')
    expect(screen.queryByText('Excluded question')).toBeNull()
    expect(screen.queryByText('Excluded answer')).toBeNull()
    expect(screen.queryByRole('button', { name: 'Save question' })).toBeNull()
    await actions.type(screen.getByLabelText('Search collection'), 'Original answer')
    expect(screen.getByText('First question')).toBeDefined()
    expect(screen.queryByText('Second question')).toBeNull()
    await actions.clear(screen.getByLabelText('Search collection'))
    await actions.click(screen.getByRole('checkbox', { name: 'Unanswered only' }))
    expect(screen.queryByText('First question')).toBeNull()
    expect(screen.getByText('Second question')).toBeDefined()
  })

  it('filters the collection to questions without tags', async () => {
    const state = fixture()
    state.tags = [{ id: 'topic', name: 'Topic', description: '', questionCount: 1 }]
    state.entries[0]!.tags = ['topic']
    setup(200, state, 'collection')
    const actions = userEvent.setup()
    await screen.findByRole('heading', { name: 'Your collection' })
    await actions.click(screen.getByText('Filter by tags (match all selected)'))
    await actions.click(screen.getByRole('checkbox', { name: 'Untagged only' }))
    expect(screen.queryByText('First question')).toBeNull()
    expect(screen.getByText('Second question')).toBeDefined()
  })

  it('sorts collection questions by date and question word count', async () => {
    const state = fixture()
    state.entries[0]!.text = 'Tiny'
    state.entries[0]!.day = '2026-03-09'
    state.entries[1]!.text = 'A rather longer question'
    state.entries[1]!.day = '2026-03-07'
    state.entries.push({ ...state.entries[0]!, id: 'q3', text: '😀 ...', day: '2026-03-08', tags: [] })
    setup(200, state, 'collection')
    const actions = userEvent.setup()
    await screen.findByRole('heading', { name: 'Your collection' })
    const questionOrder = () => screen.getAllByRole('link')
      .filter(link => link.classList.contains('question-detail-link')).map(link => link.textContent)
    const sort = screen.getByLabelText('Sort questions')
    expect(questionOrder()).toEqual(['A rather longer question', '😀 ...', 'Tiny'])
    expect((sort as HTMLSelectElement).value).toBe('date-oldest')

    await actions.selectOptions(sort, 'date-newest')
    expect(questionOrder()).toEqual(['Tiny', '😀 ...', 'A rather longer question'])
    await actions.selectOptions(sort, 'length-shortest')
    expect(questionOrder()).toEqual(['😀 ...', 'Tiny', 'A rather longer question'])
    await actions.selectOptions(sort, 'length-longest')
    expect(questionOrder()).toEqual(['A rather longer question', 'Tiny', '😀 ...'])
  })

  it('excludes and restores answers from the cleanup list', async () => {
    const writes = setup()
    const actions = userEvent.setup()
    await actions.click(await screen.findByRole('button', { name: 'Exclude answer: Original answer' }))
    expect(await screen.findByText('Answer excluded from the collection.')).toBeDefined()
    expect(screen.queryByRole('button', { name: 'Select answer: Original answer' })).toBeNull()
    expect(writes[0]).toEqual({ action: 'entry-exclude', id: 'a1', excluded: true, revision: 3 })
    await actions.selectOptions(screen.getByLabelText('Show answers'), 'excluded')
    await actions.click(screen.getByRole('button', { name: 'Restore answer: Original answer' }))
    expect(await screen.findByText('Answer restored to the collection.')).toBeDefined()
    expect(writes[1]).toEqual({ action: 'entry-exclude', id: 'a1', excluded: false, revision: 4 })
  })

  it('confirms and excludes or restores questions from the cleanup list', async () => {
    const writes = setup()
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true)
    const actions = userEvent.setup()
    await actions.click(await screen.findByRole('button', { name: 'Exclude question: First question' }))
    expect(confirm).toHaveBeenCalledWith(expect.stringContaining('hide its answers'))
    expect(await screen.findByText('Question and its answers excluded from the collection.')).toBeDefined()
    expect(screen.queryByRole('button', { name: 'Exclude question: First question' })).toBeNull()
    expect(writes[0]).toEqual({ action: 'entry-exclude', id: 'q1', excluded: true, revision: 3 })
    await actions.selectOptions(screen.getByLabelText('Show'), 'excluded')
    await actions.click(screen.getByRole('button', { name: 'Restore question: First question' }))
    expect(await screen.findByText('Question restored to the collection.')).toBeDefined()
    expect(writes[1]).toEqual({ action: 'entry-exclude', id: 'q1', excluded: false, revision: 4 })
  })

  it('orders answers by their sent time rather than their editable day', async () => {
    const state = fixture()
    state.entries.push({ ...state.entries[2], id: 'earlier', text: 'Earlier answer',
      day: '2026-03-10', sentAt: '2026-03-07T08:30:00Z' })
    setup(200, state, 'collection')
    await screen.findByRole('heading', { name: 'Your collection' })
    expect(screen.getAllByText(/^(Earlier answer|Original answer)$/).map(node => node.textContent))
      .toEqual(['Earlier answer', 'Original answer'])
  })

  it('loads the collection in batches without limiting search to visible questions', async () => {
    const state = fixture()
    state.entries = Array.from({ length: 51 }, (_, index) => ({
      ...state.entries[0], id: `q${index}`, text: `Question number ${index}`,
    }))
    setup(200, state, 'collection')
    const actions = userEvent.setup()
    await screen.findByRole('heading', { name: 'Your collection' })
    expect(screen.getAllByRole('article')).toHaveLength(50)
    await actions.click(screen.getByRole('button', { name: 'Show more questions' }))
    expect(screen.getAllByRole('article')).toHaveLength(51)
    await actions.type(screen.getByLabelText('Search collection'), 'number 50')
    expect(screen.getAllByRole('article')).toHaveLength(1)
    expect(screen.getByText('Question number 50')).toBeDefined()
    await actions.clear(screen.getByLabelText('Search collection'))
    await actions.click(screen.getByRole('button', { name: 'Show more questions' }))
    expect(screen.getAllByRole('article')).toHaveLength(51)
    await actions.selectOptions(screen.getByLabelText('Sort questions'), 'length-longest')
    expect(screen.getAllByRole('article')).toHaveLength(50)
  })

  it('matches and unpairs directly, retaining board selection and persisted state after reload', async () => {
    const writes = setup()
    const actions = userEvent.setup()
    await actions.click(await screen.findByRole('button', { name: 'Select answer: Original answer' }))
    await actions.click(screen.getByRole('button', { name: 'Match selected answer to Second question' }))
    await screen.findByText('Answer matched. Text and files were preserved.')
    expect(writes[0]).toEqual({ action: 'pair', id: 'a1', parent: 'q2', revision: 3 })
    expect(screen.getByRole('button', { name: 'Select answer: Original answer' }).getAttribute('aria-pressed')).toBe('true')
    await actions.click(screen.getByRole('button', { name: 'Reload workspace' }))
    expect((await screen.findByText('Paired with:')).textContent).toContain('Second question')
    await actions.click(screen.getByRole('button', { name: 'Unpair answer: Original answer' }))
    await screen.findByText('Answer unpaired. Find it in Unmatched answers.')
    await actions.selectOptions(screen.getByLabelText('Show answers'), 'unmatched')
    expect(screen.getByRole('button', { name: 'Select answer: Original answer' })).toBeDefined()
    expect(screen.getByText('1 unmatched answers')).toBeDefined()
    expect(writes[1]).toEqual({ action: 'pair', id: 'a1', parent: '', revision: 4 })
    await actions.click(screen.getByRole('button', { name: 'Reload workspace' }))
    expect(await screen.findByText('1 unmatched answers')).toBeDefined()
  })

  it('does not claim a failed match succeeded and preserves selected answer', async () => {
    setup(409)
    const actions = userEvent.setup()
    await actions.click(await screen.findByRole('button', { name: 'Select answer: Original answer' }))
    await actions.click(screen.getByRole('button', { name: 'Match selected answer to Second question' }))
    expect((await screen.findByRole('alert')).textContent).toContain('Changed in another tab')
    expect(screen.getByRole('button', { name: 'Select answer: Original answer' }).getAttribute('aria-pressed')).toBe('true')
    expect(screen.queryByText('Answer matched. Text and files were preserved.')).toBeNull()
    expect(screen.getByText('Paired with:').textContent).toContain('First question')
  })

  it('blocks matching during text edits and keeps question context when moving answers', async () => {
    setup()
    const actions = userEvent.setup()
    await actions.click(await screen.findByRole('button', { name: /2026-03-07.*First question/ }))
    await actions.click(screen.getByRole('button', { name: 'Select answer: Original answer' }))
    const context = screen.getByRole('region', { name: 'Selected question and answers' })
    expect(within(context).getByText('Original answer')).toBeDefined()
    await actions.click(screen.getByRole('button', { name: 'Edit question' }))
    await actions.type(screen.getByLabelText('Cleaned text'), ' edited')
    expect((screen.getByRole('button', { name: 'Match selected answer to Second question' }) as HTMLButtonElement).disabled).toBe(true)
    expect((screen.getByRole('button', { name: 'Unpair answer: Original answer' }) as HTMLButtonElement).disabled).toBe(true)
    expect((screen.getByRole('button', { name: 'Attach existing file' }) as HTMLButtonElement).disabled).toBe(true)
  })

  it('shows reset impact and only resets after explicit confirmation', async () => {
    const writes = setup()
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false)
    const actions = userEvent.setup()
    await actions.click(await screen.findByText('Start fresh: separate originals and unpair everything'))
    await actions.click(screen.getByRole('button', { name: 'Save recovery copy and start fresh' }))
    expect(writes).toEqual([])
    expect(confirm).toHaveBeenCalledWith(expect.stringContaining('Replace combined edited text'))
    confirm.mockReturnValue(true)
    await actions.click(screen.getByRole('button', { name: 'Save recovery copy and start fresh' }))
    expect(writes[0]).toEqual({ action: 'reset-originals', confirmed: true, revision: 3 })
  })

  it('attaches, detaches, and moves an individual file without moving original messages', async () => {
    const state = fixture()
    state.attachments = [{ id: 'file1', entry: '', source: 'm1', name: 'photo.png',
      byteSize: 10, url: '/api/cleanup/attachments/file1/' }]
    const writes = setup(200, state)
    const actions = userEvent.setup()
    await actions.click(await screen.findByRole('button', { name: /2026-03-07.*First question/ }))
    await actions.click(screen.getByRole('button', { name: 'Attach existing file' }))
    await actions.click(screen.getByRole('button', { name: 'Attach here: photo.png' }))
    await screen.findByText('File attached. Original messages were not moved.')
    expect(writes[0]).toEqual({ action: 'attachment-assign', id: 'file1', target: 'q1', revision: 3 })
    await actions.click(screen.getByRole('button', { name: 'Move photo.png' }))
    await actions.selectOptions(screen.getByLabelText('Move file to'), 'a1')
    await actions.click(screen.getByRole('button', { name: 'Move file' }))
    expect(writes[1]).toEqual({ action: 'attachment-assign', id: 'file1', target: 'a1', revision: 4 })
    await actions.click(screen.getByRole('button', { name: 'Original answer' }))
    await actions.click(screen.getByRole('button', { name: 'Detach photo.png' }))
    await screen.findByText('File detached. It remains in Unattached files.')
    expect(writes[2]).toEqual({ action: 'attachment-assign', id: 'file1', target: '', revision: 5 })
  })

  it('renders assigned files in collection preview', async () => {
    const state = fixture()
    state.entries[0].text = ''
    state.attachments = [{ id: 'file1', entry: 'q1', source: '', name: 'drawing.png',
      byteSize: null, url: '/api/cleanup/attachments/file1/' }]
    setup(200, state, 'collection')
    expect(await screen.findByText('Attachment-only question')).toBeDefined()
    expect(screen.getByRole('img', { name: 'drawing.png' })).toBeDefined()
    expect(screen.getByRole('link', { name: 'Download drawing.png' }).getAttribute('href'))
      .toBe('/api/cleanup/attachments/file1/')
  })

  it('saves an attachment-only manual answer through the upload flow', async () => {
    const state = fixture()
    setup(200, state)
    const next = structuredClone(state)
    next.revision += 1
    next.entries.push({ ...state.entries[2], id: 'a2', parent: '', text: '' })
    next.attachments.push({ id: 'upload1', entry: 'a2', source: '', name: 'notes.txt',
      byteSize: 5, url: '/api/cleanup/attachments/upload1/' })
    const upload = vi.spyOn(api, 'uploadCleanup').mockResolvedValue(next)
    const actions = userEvent.setup()
    await actions.click(await screen.findByRole('button', { name: '+ Add answer' }))
    await actions.upload(screen.getByLabelText('Upload files and save new entry'), new File(['notes'], 'notes.txt'))
    await screen.findByText('Files saved privately on this PC.')
    expect(upload).toHaveBeenCalledWith(3, 'fixture-csrf', expect.any(Array), '',
      expect.any(Function), expect.objectContaining({ kind: 'answer', parent: '', text: '' }))
    expect(screen.getByRole('heading', { name: 'Review answer' })).toBeDefined()
    expect(screen.getByRole('button', { name: 'Detach notes.txt' })).toBeDefined()
    expect(screen.queryByText('Unsaved changes. Save or cancel before changing source assignments.')).toBeNull()
  })

  it('retains the manual-entry draft when upload fails', async () => {
    setup()
    vi.spyOn(api, 'uploadCleanup').mockRejectedValue(new api.ApiError('Disk full', 500))
    const actions = userEvent.setup()
    await actions.click(await screen.findByRole('button', { name: '+ Add question' }))
    await actions.type(screen.getByLabelText('Cleaned text'), 'Keep these words')
    await actions.upload(screen.getByLabelText('Upload files and save new entry'), new File(['notes'], 'notes.txt'))
    expect((await screen.findByRole('alert')).textContent).toContain('Disk full')
    expect((screen.getByLabelText('Cleaned text') as HTMLTextAreaElement).value).toBe('Keep these words')
    expect(screen.queryByText('Files saved privately on this PC.')).toBeNull()
  })
})
