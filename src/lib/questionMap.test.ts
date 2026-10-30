import { describe, expect, it } from 'vitest'
import type { CleanupEntry, CleanupTag } from './api'
import { questionMapData, questionMapLayout } from './questionMap'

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
    expect(data.intersections.map(group => [group.tags, group.questions.length])).toEqual([[[], 2], [['a'], 1]])
    expect(entries).toEqual(original)
  })

  it('uses all-selected tag filtering and question text, without collapsing exact combinations', () => {
    const entries = [
      { ...question, id: 'ab', text: 'Apple', tags: ['b', 'a'] },
      { ...question, id: 'abc', text: 'Apple pie', tags: ['a', 'b', 'c'] },
      { ...question, id: 'a', text: 'Orange', tags: ['a'] },
    ]
    const data = questionMapData(entries, tags, ' APPLE ', ['a', 'b'])
    expect(data.questions.map(entry => entry.id)).toEqual(['ab', 'abc'])
    expect(data.intersections.map(group => group.tags)).toEqual([['a', 'b', 'c'], ['a', 'b']])
    expect(data.intersections.reduce((sum, group) => sum + group.questions.length, 0)).toBe(data.questions.length)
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
    expect(data.intersections.reduce((sum, group) => sum + group.questions.length, 0)).toBe(1000)
  })
})
