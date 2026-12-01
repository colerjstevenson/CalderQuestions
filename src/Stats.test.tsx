import { cleanup, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { Stats } from './Stats'
import type { CleanupEntry } from './lib/api'

const question: CleanupEntry = { id: 'q', kind: 'question', parent: '', text: 'First question',
  day: '2024-02-29', sentAt: '2024-02-29T12:00:00Z', excluded: false, favorite: false, tags: [] }
afterEach(cleanup)

describe('Stats page', () => {
  it('charts every month across the collection independently of the calendar year', async () => {
    render(<Stats entries={[question, { ...question, id: 'later', day: '2026-01-01' },
      { ...question, id: 'a', kind: 'answer', parent: 'q' }]}
      tags={[]} timezone="UTC" questionHref={id => `#${id}`} />)
    const chart = screen.getByRole('img', { name: 'Unanswered questions by month histogram' })
    expect(chart.getAttribute('viewBox')).toBe('0 0 600 240')
    const bars = [...chart.querySelectorAll('rect')]
    expect(bars).toHaveLength(24)
    expect(bars[0]?.querySelector('title')?.textContent).toBe('2024-02: 0 unanswered questions')
    expect(bars.at(-1)?.querySelector('title')?.textContent).toBe('2026-01: 1 unanswered questions')
    expect(bars.every(bar => Number(bar.getAttribute('width')) > 0)).toBe(true)
    expect(chart.querySelectorAll('text').length).toBeLessThanOrEqual(8)
    const description = chart.querySelector('desc')?.textContent
    const user = userEvent.setup()
    await user.click(screen.getByText('View exact monthly unanswered counts'))
    const panel = screen.getByRole('heading', { name: 'Unanswered questions by month' }).parentElement!
    const rows = within(panel).getAllByRole('row')
    expect(rows).toHaveLength(25)
    expect(rows.at(-1)?.textContent).toBe('2026-011')
    await user.selectOptions(screen.getByLabelText('Year'), '2025')
    expect(chart.querySelector('desc')?.textContent).toBe(description)
  })

  it('shows an empty chart state without questions and zero bars when all are answered', () => {
    const { rerender } = render(<Stats entries={[]} tags={[]} timezone="UTC" questionHref={id => `#${id}`} />)
    const panel = screen.getByRole('heading', { name: 'Unanswered questions by month' }).parentElement!
    expect(within(panel).getByText('No data for a histogram.')).toBeTruthy()
    expect(within(panel).queryByRole('img')).toBeNull()
    rerender(<Stats entries={[question, { ...question, id: 'a', kind: 'answer', parent: 'q' }]}
      tags={[]} timezone="UTC" questionHref={id => `#${id}`} />)
    const chart = screen.getByRole('img', { name: 'Unanswered questions by month histogram' })
    expect(chart.querySelector('rect')?.getAttribute('height')).toBe('0')
    expect(chart.querySelector('desc')?.textContent).toBe('2024-02: 0 unanswered questions')
    expect(chart.outerHTML).not.toMatch(/NaN|Infinity/)
  })

  it('fits dense histograms into a fixed viewBox without losing or inverting bars', () => {
    render(<Stats entries={[{ ...question, text: 'word '.repeat(1000) }]}
      tags={[]} timezone="UTC" questionHref={id => `#${id}`} />)
    const chart = screen.getByRole('img', { name: 'Question length histogram' })
    expect(chart.getAttribute('viewBox')).toBe('0 0 600 240')
    expect(chart.getAttribute('style')).toBeNull()
    const bars = [...chart.querySelectorAll('rect')]
    expect(bars).toHaveLength(201)
    expect(bars.every(bar => Number(bar.getAttribute('width')) > 0)).toBe(true)
    expect(chart.querySelectorAll('text').length).toBeLessThanOrEqual(9)
    expect(bars.at(-1)?.querySelector('title')?.textContent).toBe('1000-1004 words: 1 questions')
  })

  it('shows separate accessible length histograms and exact bin counts', async () => {
    render(<Stats entries={[question, { ...question, id: 'zero', text: '' },
      { ...question, id: 'a', kind: 'answer', parent: 'q', text: 'One two three' }]}
      tags={[]} timezone="UTC" questionHref={id => `#${id}`} />)
    const questionChart = screen.getByRole('img', { name: 'Question length histogram' })
    const answerChart = screen.getByRole('img', { name: 'Answer length histogram' })
    expect(questionChart.querySelector('desc')?.textContent).toBe('0-4 words: 2 questions')
    expect(answerChart.querySelector('desc')?.textContent).toBe('0-4 words: 1 answers')
    const panel = screen.getByRole('heading', { name: 'Question word counts' }).parentElement!
    await userEvent.setup().click(within(panel).getByText('View exact histogram counts'))
    const rows = within(panel).getAllByRole('row')
    expect(rows.map(row => row.textContent)).toEqual(['WordsQuestions', '0-42'])
  })

  it('renders all months, accessible mixed-day statuses, day details, links, and empty days', async () => {
    const user = userEvent.setup()
    const open = vi.fn()
    render(<Stats entries={[question, { ...question, id: 'q2', text: 'Unanswered' },
      { ...question, id: 'a', kind: 'answer', parent: 'q', text: 'A longer answer', day: '2025-01-01' }]}
      tags={[]} timezone="America/Toronto" questionHref={id => `#collection/questions/${id}`} onOpenQuestion={open} />)
    expect(screen.getAllByRole('region', { name: /2024$/ })).toHaveLength(12)
    expect(screen.getAllByRole('button')).toHaveLength(366)
    const leap = screen.getByRole('button', { name: '2024-02-29: Question with answers; 2 questions, 1 answers, 1 unanswered' })
    expect(leap.querySelector('.stats-dot.answered')).toBeTruthy()
    await user.click(leap)
    expect(leap.getAttribute('aria-pressed')).toBe('true')
    const detail = screen.getByText('2 questions · 1 answers · 1 unanswered').parentElement!
    const link = within(detail).getByRole('link', { name: 'First question' })
    expect(link.getAttribute('href')).toBe('#collection/questions/q')
    await user.click(link)
    expect(open).toHaveBeenCalledWith('q')
    await user.click(screen.getByRole('button', { name: /2024-03-01: No question/ }))
    expect(screen.getByText('No questions on this day.')).toBeTruthy()
    const answers = screen.getByRole('heading', { name: 'Answer word counts' }).parentElement!
    expect(within(answers).getAllByRole('link')[0]?.getAttribute('href')).toBe('#collection/questions/q')
  })

  it('defaults to the latest question year, includes gap years, clears day selection, and updates monthly totals', async () => {
    const user = userEvent.setup()
    render(<Stats entries={[question, { ...question, id: 'later', day: '2026-01-01' }]}
      tags={[]} timezone="UTC" questionHref={id => `#${id}`} />)
    expect((screen.getByLabelText('Year') as HTMLSelectElement).value).toBe('2026')
    expect(screen.getByRole('heading', { name: 'Monthly totals for 2026' })).toBeTruthy()
    await user.click(screen.getByRole('button', { name: /2026-01-01: Question only/ }))
    await user.selectOptions(screen.getByLabelText('Year'), '2025')
    expect(screen.queryByText('2026-01-01')).toBeNull()
    expect(screen.getByRole('heading', { name: 'Monthly totals for 2025' })).toBeTruthy()
    expect(screen.getAllByRole('button')).toHaveLength(365)
    expect(screen.getAllByRole('button', { name: /No question/ })).toHaveLength(365)
  })

  it('shows honest empty states and zero-word attachment entries', () => {
    const { rerender } = render(<Stats entries={[]} tags={[]} timezone="UTC" questionHref={id => `#${id}`} />)
    expect(screen.getAllByText('No data').length).toBeGreaterThan(0)
    expect(screen.queryByText(/NaN|Infinity/)).toBeNull()
    rerender(<Stats entries={[{ ...question, text: '' }]} tags={[]} timezone="UTC" questionHref={id => `#${id}`} />)
    expect(screen.getAllByRole('link', { name: 'Attachment-only question' })).toHaveLength(2)
  })
})
