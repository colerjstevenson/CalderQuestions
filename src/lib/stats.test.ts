import { describe, expect, it, vi } from 'vitest'
import type { CleanupEntry } from './api'
import { collectionStats, monthDays, monthlyStats, statsYears, unansweredByMonth, wordCount } from './stats'

function entry(id: string, changes: Partial<CleanupEntry> = {}): CleanupEntry {
  return { id, kind: 'question', parent: '', text: 'Two words', day: '2024-02-29',
    sentAt: '2024-02-29T12:00:00Z', excluded: false, favorite: false, tags: [], ...changes }
}

describe('Collection statistics', () => {
  it('groups currently unanswered questions across years with zero-count intervening months', () => {
    const stats = collectionStats([
      entry('last', { day: '2025-02-01' }),
      entry('first', { day: '2023-12-31' }),
      entry('answered', { day: '2024-01-01' }),
      entry('answer', { kind: 'answer', parent: 'answered', day: '2025-02-02' }),
      entry('excluded-answer', { kind: 'answer', parent: 'first', excluded: true }),
      entry('excluded', { day: '2022-01-01', excluded: true }),
      entry('excluded-last', { day: '2026-01-01', excluded: true }),
    ], [])
    const months = unansweredByMonth(stats)
    expect(months).toHaveLength(15)
    expect(months[0]).toEqual({ month: '2023-12', count: 1 })
    expect(months.at(-1)).toEqual({ month: '2025-02', count: 1 })
    expect(months.slice(1, -1).every(bin => bin.count === 0)).toBe(true)
    expect(months.reduce((sum, bin) => sum + bin.count, 0)).toBe(stats.unanswered)
    expect(unansweredByMonth(collectionStats([], []))).toEqual([])
    expect(unansweredByMonth(collectionStats([
      entry('q'), entry('a', { kind: 'answer', parent: 'q' }),
    ], []))).toEqual([{ month: '2024-02', count: 0 }])
  })

  it('excludes zero-word answers only from shortest answer, preserving counts and distributions', () => {
    const entries = [
      entry('q'),
      entry('blank', { kind: 'answer', parent: 'q', text: '' }),
      entry('emoji', { kind: 'answer', parent: 'q', text: '😀 ...' }),
      entry('text', { kind: 'answer', parent: 'q', text: 'Yes' }),
      entry('tie', { kind: 'answer', parent: 'q', text: 'Okay' }),
    ]
    const stats = collectionStats(entries, [])
    expect(stats.answerWords.shortest).toMatchObject({ words: 1, entry: { id: 'text' }, ties: 2 })
    expect(stats.answers).toHaveLength(4)
    expect(stats.answerWords.total).toBe(2)
    expect(stats.answerWords.average).toBe(0.5)
    expect(stats.answerWords.histogram).toEqual([
      { min: 0, max: 4, count: 4 },
    ])
    const zeroOnly = collectionStats(entries.slice(0, 3), [])
    expect(zeroOnly.answerWords.shortest).toBeNull()
    expect(zeroOnly.answerWords.longest?.words).toBe(0)
  })

  it('builds equal-width histograms with exact boundaries, empty bins, and no lost entries', () => {
    const counts = [0, 1, 4, 5, 9, 10, 39]
    const stats = collectionStats(counts.map((words, index) =>
      entry(String(index), { text: Array.from({ length: words }, () => 'word').join(' ') })), [])
    expect(stats.questionWords.histogram).toEqual([
      { min: 0, max: 4, count: 3 }, { min: 5, max: 9, count: 2 },
      { min: 10, max: 14, count: 1 }, { min: 15, max: 19, count: 0 },
      { min: 20, max: 24, count: 0 }, { min: 25, max: 29, count: 0 },
      { min: 30, max: 34, count: 0 }, { min: 35, max: 39, count: 1 },
    ])
    expect(stats.answerWords.histogram).toEqual([])
    expect(stats.questionWords.histogram.reduce((sum, bin) => sum + bin.count, 0)).toBe(counts.length)
    expect(collectionStats([entry('zero', { text: '' })], []).questionWords.histogram)
      .toEqual([{ min: 0, max: 4, count: 1 }])
    for (const maximum of [9, 10, 99, 100, 999, 1000]) {
      const histogram = collectionStats([entry('large', { text: 'word '.repeat(maximum) })], []).questionWords.histogram
      expect(histogram.length).toBe(Math.floor(maximum / 5) + 1)
      expect(histogram.every(bin => bin.max - bin.min === 4 && bin.min % 5 === 0)).toBe(true)
      expect(histogram.at(-1)?.count).toBe(1)
      expect(histogram.at(-1)!.max).toBeGreaterThanOrEqual(maximum)
    }
  })

  it('counts included Collection entries only, reconciles days/months, and groups answers by question date', () => {
    const stats = collectionStats([
      entry('q1', { tags: ['a', 'b', 'a'] }), entry('q2'),
      entry('q3', { excluded: true }),
      entry('q4', { day: '2026-01-01' }),
      entry('a1', { kind: 'answer', parent: 'q1', day: '2025-01-01' }),
      entry('a2', { kind: 'answer', parent: 'q1' }),
      entry('a3', { kind: 'answer', parent: 'q2', excluded: true }),
      entry('a4', { kind: 'answer', parent: 'q3' }),
      entry('a5', { kind: 'answer' }),
      entry('a6', { kind: 'answer', parent: 'missing' }),
    ], [
      { id: 'a', name: 'A', description: '' },
      { id: 'b', name: 'B', description: '' },
      { id: 'unused', name: 'Unused', description: '' },
    ])
    expect(stats.questions).toHaveLength(3)
    expect(stats.answers).toHaveLength(2)
    expect(stats.answered).toBe(1)
    expect(stats.unanswered).toBe(2)
    expect(stats.answerRate).toBeCloseTo(100 / 3)
    expect(stats.averageAnswers).toBeCloseTo(2 / 3)
    expect(stats.days.get('2024-02-29')).toMatchObject({ answers: 2, unanswered: 1 })
    expect(stats.days.has('2025-01-01')).toBe(false)
    expect(stats.tags).toEqual([
      { id: 'a', name: 'A', questions: 1, answers: 2 },
      { id: 'b', name: 'B', questions: 1, answers: 2 },
      { id: '', name: 'Untagged', questions: 2, answers: 0 },
    ])
    expect(statsYears(stats, 'America/Toronto')).toEqual([2024, 2025, 2026])
    const months = monthlyStats(stats, 2024)
    expect(months).toHaveLength(12)
    expect(months[1]).toEqual({ questions: 2, answers: 2, unanswered: 1 })
    expect(months.reduce((sum, month) => sum + month.questions, 0)).toBe(2)
    expect(monthlyStats(stats, 2025).every(month => !month.questions && !month.answers)).toBe(true)
    expect(monthlyStats(stats, 2026)[0]).toEqual({ questions: 1, answers: 0, unanswered: 1 })
  })

  it('measures words, zero-word entries, exact averages, and deterministic ties', () => {
    expect(wordCount("  don't well-known \n café 123 ... \t 😀 ")).toBe(4)
    expect(wordCount('')).toBe(0)
    expect(wordCount('😀 ...')).toBe(0)
    const stats = collectionStats([
      entry('z', { text: '' }), entry('b', { text: 'One two three' }),
      entry('a', { text: 'One two three' }),
    ], [])
    expect(stats.questionWords.total).toBe(6)
    expect(stats.questionWords.average).toBe(2)
    expect(stats.questionWords.shortest).toMatchObject({ words: 0, entry: { id: 'z' }, ties: 1 })
    expect(stats.questionWords.longest).toMatchObject({ words: 3, entry: { id: 'a' }, ties: 2 })
    expect(stats.answerWords.average).toBeNull()
    expect(stats.answerWords.longest).toBeNull()
  })

  it('handles empty data and uses the workspace timezone for the empty calendar year', () => {
    vi.useFakeTimers()
    try {
      vi.setSystemTime(new Date('2026-01-01T01:00:00Z'))
      const stats = collectionStats([], [])
      expect(stats.answerRate).toBeNull()
      expect(stats.averageAnswers).toBeNull()
      expect(statsYears(stats, 'America/Toronto')).toEqual([2025])
      expect(statsYears(stats, 'UTC')).toEqual([2026])
    } finally { vi.useRealTimers() }
  })

  it('orders tied lengths by actual sent time even when timestamp offsets differ', () => {
    const stats = collectionStats([
      entry('later', { sentAt: '2024-02-29T10:00:00-05:00' }),
      entry('earlier', { sentAt: '2024-02-29T12:00:00Z' }),
    ], [])
    expect(stats.questionWords.shortest?.entry.id).toBe('earlier')
  })

  it('aligns leap years, month boundaries, and weekdays without local timezone shifts', () => {
    expect(monthDays(2024, 1)).toEqual({ count: 29, offset: 4 })
    expect(monthDays(2025, 1)).toEqual({ count: 28, offset: 6 })
    expect(monthDays(2026, 0)).toEqual({ count: 31, offset: 4 })
    expect(monthDays(2026, 11)).toEqual({ count: 31, offset: 2 })
  })
})
