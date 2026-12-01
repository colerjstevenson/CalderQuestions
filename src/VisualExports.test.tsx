import { cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it } from 'vitest'
import { Stats } from './Stats'
import { QuestionMap } from './QuestionMap'
import { initialMapState } from './lib/questionMap'
import { snapshotVisual } from './lib/visualPng'
import type { VisualKind } from './lib/visualPng'
import type { CleanupEntry } from './lib/api'

const question: CleanupEntry = {
  id: 'q1', kind: 'question', parent: '', text: 'Public question', day: '2024-02-29',
  sentAt: '2024-02-29T12:00:00Z', favorite: false, excluded: false, tags: ['a'],
}
const entries = [question, { ...question, id: 'q2', day: '2026-03-07', tags: [] },
  { ...question, id: 'a1', kind: 'answer' as const, parent: 'q1', text: 'Answer words' },
  { ...question, id: 'private', text: 'Secret question', tags: ['private'] }]
const tags = [{ id: 'a', name: 'Public topic', description: '' }, { id: 'private', name: 'Private', description: '' }]
afterEach(cleanup)

function snapshot(marker: HTMLElement, kind: VisualKind) {
  return snapshotVisual(marker.closest<HTMLElement>('[data-visual-region]')!,
    marker.dataset.visualTitle!, marker.dataset.visualContext!, kind)
}

describe('visual export sources', () => {
  it('prepares seven isolated Stats sources without individual buttons or detail lists', async () => {
    const { container } = render(<Stats entries={entries} tags={tags} timezone="UTC" questionHref={id => `#${id}`} exportSource />)
    const actions = userEvent.setup()
    await actions.selectOptions(screen.getByLabelText('Year'), '2024')
    await actions.click(screen.getByRole('button', { name: /2024-02-29:/ }))
    const markers = container.querySelectorAll<HTMLElement>('[data-visual-title]')
    expect(markers).toHaveLength(7)
    expect(screen.queryByRole('button', { name: /^Export PNG:/ })).toBeNull()
    for (const marker of markers) {
      const image = snapshot(marker, 'chart')
      expect(image.querySelector('button[data-visual-omit], .stats-selected, .stats-extreme, details, select')).toBeNull()
    }
    const calendar = snapshot(container.querySelector<HTMLElement>('[data-visual-kind="calendar"]')!, 'calendar')
    expect(calendar.querySelectorAll('.stats-month')).toHaveLength(12)
    expect(calendar.querySelectorAll('.stats-day')).toHaveLength(366)
    expect(calendar.querySelector('[aria-pressed="true"]')).not.toBeNull()
    expect(calendar.textContent).toContain('Question with answers')
    expect(calendar.textContent).not.toContain('Public question')
  })

  it('preserves filtered map sources and selection but strips live pan/zoom and Private data', () => {
    for (const view of ['network', 'cooccurrence', 'timeline', 'groups'] as const) {
      const { container, unmount } = render(<QuestionMap entries={entries} tags={tags}
        state={{ ...initialMapState(), view, search: 'Public', tags: ['a'],
          viewport: { x: 150, y: 200, zoom: 4 }, selection: { kind: 'group', tag: 'a' } }}
        onChange={() => {}} questionHref={id => `#${id}`} exportSource />)
      const marker = container.querySelector<HTMLElement>('[data-visual-title]')!
      const image = snapshot(marker, 'network')
      expect(image.textContent).toContain('Search: Public')
      expect(image.textContent).toContain('Tags (match all): Public topic')
      expect(image.textContent).toContain('Selection:')
      expect(image.textContent).not.toMatch(/Private|Secret question/)
      expect(image.querySelector('.map-question-list, .map-focus, .map-toolbar')).toBeNull()
      if (view === 'network') {
        expect(image.querySelector('[data-visual-viewport]')?.hasAttribute('transform')).toBe(false)
        expect(container.querySelector('[data-visual-viewport]')?.hasAttribute('transform')).toBe(true)
        expect(image.querySelectorAll('.selected')).toHaveLength(1)
      }
      if (view === 'groups') expect(image.querySelectorAll('.map-square')).toHaveLength(1)
      unmount()
    }
  })

  it('does not expose export controls on static/default components, and empty map sources remain explicit', () => {
    const { container, unmount } = render(<Stats entries={[]} tags={[]} timezone="UTC" questionHref={id => `#${id}`} />)
    expect(container.querySelector('[data-visual-title]')).toBeNull()
    expect(screen.queryByRole('button', { name: /Export/ })).toBeNull()
    unmount()
    for (const view of ['network', 'cooccurrence', 'timeline', 'groups'] as const) {
      const result = render(<QuestionMap entries={[]} tags={[]} state={{ ...initialMapState(), view }}
        onChange={() => {}} questionHref={id => `#${id}`} exportSource />)
      expect(result.container.querySelector('[data-visual-title]')).not.toBeNull()
      expect(result.container.textContent).toMatch(/No questions|No tagged questions/)
      result.unmount()
    }
  })
})
