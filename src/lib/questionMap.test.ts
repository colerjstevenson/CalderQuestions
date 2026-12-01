import { describe, expect, it } from 'vitest'
import type { CleanupEntry, CleanupTag } from './api'
import { cooccurrence, questionMapData, questionMapLayout, selectedQuestions, selectionLabel, tagGroups, tagTimeline } from './questionMap'

const question: CleanupEntry = { id: 'q', kind: 'question', parent: '', text: 'Question',
  day: '2026-03-07', sentAt: '2026-03-07T12:00:00Z', excluded: false, favorite: false, tags: [] }
const tags: CleanupTag[] = [
  { id: 'a', name: 'A', description: '' }, { id: 'b', name: 'B', description: '' },
  { id: 'c', name: 'C', description: '' }, { id: 'p', name: ' pRiVaTe ', description: 'Hidden' },
]

describe('question map data', () => {
  it('removes excluded questions, answers, and every Private-tagged question before aggregation', () => {
    const entries = [
      question, { ...question, id: 'attachment', text: '' },
      { ...question, id: 'excluded', excluded: true, tags: ['a'] },
      { ...question, id: 'private', tags: ['p'] },
      { ...question, id: 'mixed', tags: ['p', 'a'] },
      { ...question, id: 'answer', kind: 'answer' as const, tags: ['b'] },
      { ...question, id: 'public', tags: ['a', 'a', 'missing'] },
    ]
    const original = structuredClone(entries)
    const data = questionMapData(entries, tags)
    expect(data.eligible.map(entry => entry.id)).toEqual(['attachment', 'public', 'q'])
    expect(data.tags.map(tag => [tag.id, tag.count, tag.total])).toEqual([['a', 1, 1]])
    expect(data.questions.find(entry => entry.id === 'public')?.tags).toEqual(['a'])
    expect(entries).toEqual(original)
  })

  it('uses all-selected tag filtering and question text', () => {
    const entries = [
      { ...question, id: 'ab', text: 'Apple', tags: ['b', 'a'] },
      { ...question, id: 'abc', text: 'Apple pie', tags: ['a', 'b', 'c'] },
      { ...question, id: 'a', text: 'Orange', tags: ['a'] },
    ]
    const data = questionMapData(entries, tags, ' APPLE ', ['a', 'b'])
    expect(data.questions.map(entry => entry.id)).toEqual(['ab', 'abc'])
    expect(data.tags.find(tag => tag.id === 'a')).toMatchObject({ count: 2, total: 3 })
    expect(questionMapData(entries, tags, 'not found').questions).toEqual([])
    expect(questionMapData(entries, tags, '', ['c', 'missing']).activeTags).toEqual(['c'])
    expect(questionMapData([...entries].reverse(), [...tags].reverse())).toEqual(questionMapData(entries, tags))
  })
})

describe('question network layout', () => {
  it('handles empty, single-tag, and repeated membership data with distinct question nodes', () => {
    const empty = questionMapLayout(questionMapData([], tags))
    expect(empty.nodes).toEqual([])
    expect(empty.links).toEqual([])
    const data = questionMapData([question, { ...question, id: 'tagged', tags: ['a', 'a'] },
      { ...question, id: 'same', tags: ['a'] }], tags)
    const layout = questionMapLayout(data)
    expect(layout.nodes.filter(node => node.kind === 'question')).toHaveLength(3)
    expect(layout.nodes.filter(node => node.kind === 'tag')).toHaveLength(1)
    expect(layout.nodes.filter(node => node.kind === 'untagged')).toHaveLength(1)
    expect(layout.links.filter(link => !link.synthetic)).toHaveLength(2)
    expect(layout.links.filter(link => link.synthetic)).toHaveLength(1)
    expect(layout.nodes.every(node => Number.isFinite(node.x) && Number.isFinite(node.y))).toBe(true)
    expect(new Set(layout.nodes.map(node => `${node.x},${node.y}`)).size).toBe(layout.nodes.length)
    expect(questionMapLayout(data)).toEqual(layout)
  })

  it('keeps every node and membership for 1,000 questions and 30 tags with deterministic finite geometry', () => {
    const manyTags = Array.from({ length: 30 }, (_, index) => ({ id: `t${index}`, name: `Tag ${index}`, description: '' }))
    const entries = Array.from({ length: 1000 }, (_, index) => ({ ...question, id: `q${index}`,
      tags: [`t${index % 30}`, `t${(index + 7) % 30}`] }))
    const data = questionMapData(entries, manyTags)
    const layout = questionMapLayout(data)
    expect(layout.nodes).toHaveLength(1030)
    expect(layout.links).toHaveLength(2000)
    expect(layout.nodes.every(node => Number.isFinite(node.x) && Number.isFinite(node.y)
      && node.x > 0 && node.x < layout.width && node.y > 0 && node.y < layout.height)).toBe(true)
    expect(new Set(layout.nodes.filter(node => node.question).map(node => `${node.x},${node.y}`)).size).toBe(1000)
    const again = questionMapLayout(questionMapData([...entries].reverse(), [...manyTags].reverse()))
    expect(again.nodes.map(node => [node.id, node.x, node.y])).toEqual(layout.nodes.map(node => [node.id, node.x, node.y]))
    expect(tagGroups(data).reduce((sum, group) => sum + group.questions.length, 0)).toBe(1000)
  })
})

describe('tag views', () => {
  const entries = [
    { ...question, id: 'ab', day: '2026-01-05', tags: ['a', 'b'] },
    { ...question, id: 'abc', day: '2026-01-20', tags: ['a', 'b', 'c'] },
    { ...question, id: 'a', day: '2026-04-02', tags: ['a'] },
    { ...question, id: 'none', day: '2026-04-09', tags: [] },
  ]
  const data = questionMapData(entries, tags)

  it('counts overlapping tag pairs, with totals on the diagonal and tags ordered by count', () => {
    const heat = cooccurrence(data)
    expect(heat.tags.map(tag => tag.id)).toEqual(['a', 'b', 'c'])
    expect(heat.cells).toEqual([[3, 2, 1], [2, 2, 1], [1, 1, 1]])
    expect(heat.max).toBe(2)
    expect(cooccurrence(questionMapData([], tags))).toEqual({ tags: [], cells: [], max: 0 })
  })

  it('fills every month between the first and last question, including Untagged', () => {
    const timeline = tagTimeline(data)
    expect(timeline.months).toEqual(['2026-01', '2026-02', '2026-03', '2026-04'])
    expect(timeline.totals).toEqual([2, 0, 0, 2])
    expect(timeline.rows.map(row => [row.tag, row.cells, row.total])).toEqual([
      ['a', [2, 0, 0, 1], 3], ['b', [2, 0, 0, 0], 2], ['c', [1, 0, 0, 0], 1], [null, [0, 0, 0, 1], 1]])
    expect(timeline.max).toBe(2)
    const wrap = tagTimeline(questionMapData([{ ...question, day: '2025-11-30' }, { ...question, id: 'x', day: '2026-02-01' }], tags))
    expect(wrap.months).toEqual(['2025-11', '2025-12', '2026-01', '2026-02'])
  })

  it('places each question once, under its least common tag', () => {
    const groups = tagGroups(data)
    expect(groups.map(group => [group.tag, group.questions.map(entry => entry.id)])).toEqual([
      ['a', ['a']], ['b', ['ab']], ['c', ['abc']], [null, ['none']]])
    expect(tagGroups(questionMapData([...entries].reverse(), [...tags].reverse()))).toEqual(groups)
  })

  it('resolves and labels every selection kind', () => {
    const ids = (selection: Parameters<typeof selectedQuestions>[1]) => selectedQuestions(data, selection).map(entry => entry.id)
    expect(ids(null)).toHaveLength(4)
    expect(ids({ kind: 'pair', a: 'a', b: 'b' })).toEqual(['ab', 'abc'])
    expect(ids({ kind: 'pair', a: 'a', b: 'a' })).toEqual(['a', 'ab', 'abc'])
    expect(ids({ kind: 'month', tag: 'a', month: '2026-01' })).toEqual(['ab', 'abc'])
    expect(ids({ kind: 'month', tag: null, month: '2026-04' })).toEqual(['none'])
    expect(ids({ kind: 'group', tag: 'b' })).toEqual(['ab'])
    expect(ids({ kind: 'group', tag: 'missing' })).toEqual([])
    expect(selectionLabel(data, { kind: 'pair', a: 'a', b: 'b' })).toBe('Questions tagged A + B')
    expect(selectionLabel(data, { kind: 'pair', a: 'a', b: 'a' })).toBe('Questions tagged A')
    expect(selectionLabel(data, { kind: 'month', tag: null, month: '2026-04' })).toBe('Untagged questions in 2026-04')
    expect(selectionLabel(data, { kind: 'group', tag: 'c' })).toBe('Questions grouped under C')
  })
})
