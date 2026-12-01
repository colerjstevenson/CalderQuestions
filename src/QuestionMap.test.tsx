import { useState } from 'react'
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { QuestionMap } from './QuestionMap'
import type { CleanupEntry, CleanupTag } from './lib/api'
import { initialMapState } from './lib/questionMap'

const question: CleanupEntry = { id: 'q', kind: 'question', parent: '', text: 'First question',
  day: '2026-03-07', sentAt: '2026-03-07T12:00:00Z', excluded: false, favorite: false, tags: ['a', 'b'] }
const tags: CleanupTag[] = [
  { id: 'a', name: 'A', description: 'First tag' }, { id: 'b', name: 'B', description: '' },
  { id: 'p', name: 'Private', description: 'Never expose' },
]
const entries = [question, { ...question, id: 'q2', text: 'Second question', tags: ['a'] },
  { ...question, id: 'zero', text: '', tags: [] }, { ...question, id: 'private', text: 'Secret question', tags: ['p', 'a'] },
  { ...question, id: 'excluded', excluded: true }]

function setup(values = entries) {
  const open = vi.fn()
  function Host() {
    const [state, setState] = useState(initialMapState)
    return <QuestionMap entries={values} tags={tags} state={state} onChange={setState}
      questionHref={id => `#map/questions/${id}`} onOpenQuestion={open} />
  }
  render(<Host />)
  return open
}
afterEach(cleanup)

describe('Question Map', () => {
  it('renders every eligible dot and real detail links without private labels or entries', async () => {
    const open = setup()
    const user = userEvent.setup()
    const network = screen.getByRole('group', { name: /Question network/ })
    expect(within(network).getAllByRole('link')).toHaveLength(3)
    expect(screen.getByText('3 of 3 eligible questions')).toBeTruthy()
    expect(screen.queryByText(/Secret question|Never expose|Private/)).toBeNull()
    expect(within(network).getByRole('link', { name: /Attachment-only question/ })).toBeTruthy()
    const link = within(network).getByRole('link', { name: /First question/ })
    expect(link.getAttribute('href')).toBe('#map/questions/q')
    fireEvent.focus(link)
    expect(network.querySelectorAll('.map-edge.active')).toHaveLength(2)
    await user.click(link)
    expect(open).toHaveBeenCalledWith('q')
    open.mockClear()
    fireEvent.click(link, { ctrlKey: true })
    expect(open).not.toHaveBeenCalled()
    const listLink = within(screen.getByRole('region', { name: 'Map question links' })).getByRole('link', { name: 'First question' })
    listLink.focus()
    await user.keyboard('{Enter}')
    expect(open).toHaveBeenCalledWith('q')
  })

  it('combines filters, selects co-occurring tags, and reveals their question links', async () => {
    setup()
    const user = userEvent.setup()
    await user.click(screen.getByText('Filter map by tags (match all selected)'))
    await user.click(screen.getByLabelText('A (2/2)'))
    expect(screen.getByText('2 of 3 eligible questions')).toBeTruthy()
    await user.click(screen.getByRole('button', { name: 'Co-occurrence' }))
    const heat = screen.getByRole('region', { name: 'Tag co-occurrence counts' })
    expect(within(heat).getByRole('button', { name: 'A: 2 questions' })).toBeTruthy()
    await user.click(within(heat).getByRole('button', { name: 'A + B: 1 question' }))
    expect(screen.getByRole('heading', { name: 'Questions tagged A + B' })).toBeTruthy()
    expect(within(screen.getByRole('region', { name: 'Map question links' })).getAllByRole('link')).toHaveLength(1)
    await user.click(screen.getByRole('button', { name: 'Network' }))
    expect(document.querySelectorAll('.map-question.selected')).toHaveLength(1)
    await user.click(screen.getByRole('button', { name: 'Show all map questions' }))
    expect(document.querySelectorAll('.map-question.selected')).toHaveLength(0)
    await user.click(screen.getByRole('button', { name: 'Clear map filters' }))
    await user.type(screen.getByLabelText('Search question text'), 'Second')
    expect(screen.getByText('1 of 3 eligible questions')).toBeTruthy()
    await user.type(screen.getByLabelText('Search question text'), ' no match')
    expect(screen.getByText('No questions match these map filters.')).toBeTruthy()
  })

  it('selects tag-month cells and question groups, and filter changes clear the selection', async () => {
    setup([...entries, { ...question, id: 'may', text: 'May question', day: '2026-05-01', tags: ['b'] }])
    const user = userEvent.setup()
    await user.click(screen.getByRole('button', { name: 'Tags over time' }))
    const timeline = screen.getByRole('region', { name: 'Tag counts by month' })
    expect(within(timeline).getAllByRole('columnheader').map(cell => cell.textContent))
      .toEqual(['2026-03', '2026-04', '2026-05', 'Total'])
    await user.click(within(timeline).getByRole('button', { name: 'Untagged in 2026-03: 1 question' }))
    expect(screen.getByRole('heading', { name: 'Untagged questions in 2026-03' })).toBeTruthy()
    await user.click(within(timeline).getByRole('button', { name: 'B in 2026-05: 1 question' }))
    const links = screen.getByRole('region', { name: 'Map question links' })
    expect(within(links).getAllByRole('link').map(link => link.textContent)).toEqual(['May question'])
    await user.click(screen.getByRole('button', { name: 'Groups' }))
    expect(screen.getAllByRole('region', { name: / group$/ }).map(group => group.getAttribute('aria-label')))
      .toEqual(['A group', 'B group', 'Untagged group'])
    await user.click(screen.getByRole('button', { name: 'A (2)' }))
    expect(screen.getByRole('heading', { name: 'Questions grouped under A' })).toBeTruthy()
    expect(within(links).getAllByRole('link')).toHaveLength(2)
    await user.type(screen.getByLabelText('Search question text'), 'question')
    expect(screen.getByRole('heading', { name: 'Question links' })).toBeTruthy()
  })

  it('bounds zoom, supports keyboard panning, and resets the viewport', async () => {
    setup()
    const user = userEvent.setup()
    for (let i = 0; i < 10; i++) await user.click(screen.getByRole('button', { name: 'Zoom in' }))
    expect(screen.getByRole('button', { name: 'Zoom in' }).hasAttribute('disabled')).toBe(true)
    expect(screen.getByText('600%')).toBeTruthy()
    for (let i = 0; i < 12; i++) await user.click(screen.getByRole('button', { name: 'Zoom out' }))
    expect(screen.getByText('50%')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Zoom out' }).hasAttribute('disabled')).toBe(true)
    const network = screen.getByRole('group', { name: /Question network/ })
    const before = network.querySelector('g')!.getAttribute('transform')
    fireEvent.keyDown(network, { key: 'ArrowLeft' })
    expect(network.querySelector('g')!.getAttribute('transform')).not.toBe(before)
    await user.click(screen.getByRole('button', { name: 'Fit / reset map' }))
    expect(screen.getByText('100%')).toBeTruthy()
  })

  it('keeps all nodes and totals when accessible lists are progressively displayed', async () => {
    setup(Array.from({ length: 55 }, (_, index) => ({ ...question, id: `q${index}` })))
    expect(within(screen.getByRole('group', { name: /Question network/ })).getAllByRole('link')).toHaveLength(55)
    const links = screen.getByRole('region', { name: 'Map question links' })
    expect(within(links).getAllByRole('link')).toHaveLength(50)
    await userEvent.setup().click(screen.getByRole('button', { name: 'Show more map questions' }))
    expect(within(links).getAllByRole('link')).toHaveLength(55)
  })

  it('has honest empty states for no data or only private questions', () => {
    const { unmount } = render(<QuestionMap entries={[]} tags={[]} state={initialMapState()} onChange={vi.fn()} questionHref={id => `#${id}`} />)
    expect(screen.getByText('No eligible questions to map.')).toBeTruthy()
    unmount()
    setup([{ ...question, tags: ['p'] }])
    expect(screen.getByText('0 of 0 eligible questions')).toBeTruthy()
    expect(screen.getByText('No eligible questions to map.')).toBeTruthy()
    expect(screen.queryByRole('group', { name: /Question network/ })).toBeNull()
  })
})
