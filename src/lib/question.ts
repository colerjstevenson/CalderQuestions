import type { CleanupEntry, CleanupTag, CleanupWorkspace, TagSelection } from './api'
import { wordCount } from './stats'

export type QuestionSort = 'date-oldest' | 'date-newest' | 'length-shortest' | 'length-longest'

export interface QuestionFilters {
  search: string
  unanswered: boolean
  untagged: boolean
  tags: string[]
}

export function matchesQuestion(question: CleanupEntry, answers: CleanupEntry[], filters: QuestionFilters) {
  const activeAnswers = answers.filter(answer => !answer.excluded)
  return filters.tags.every(tag => question.tags.includes(tag))
    && (!filters.untagged || !question.tags.length)
    && (!filters.unanswered || !activeAnswers.length)
    && `${question.day} ${question.text} ${activeAnswers.map(answer => answer.text).join(' ')}`
      .toLowerCase().includes(filters.search.toLowerCase())
}

export function sortQuestions(questions: CleanupEntry[], sort: QuestionSort): CleanupEntry[] {
  const dateOrder = (a: CleanupEntry, b: CleanupEntry, direction: number) =>
    direction * a.day.localeCompare(b.day)
      || a.sentAt.localeCompare(b.sentAt)
      || a.id.localeCompare(b.id)
  return [...questions].sort((a, b) => {
    if (sort === 'date-oldest') return dateOrder(a, b, 1)
    if (sort === 'date-newest') return dateOrder(a, b, -1)
    const lengthOrder = sort === 'length-shortest'
      ? wordCount(a.text) - wordCount(b.text)
      : wordCount(b.text) - wordCount(a.text)
    return lengthOrder || dateOrder(a, b, 1)
  })
}

export function questionEntries(workspace: CleanupWorkspace, id: string): CleanupEntry[] {
  const root = workspace.entries.find(entry => entry.id === id)
  const answers = workspace.entries.filter(entry => entry.parent === id)
    .sort((a, b) => Date.parse(a.sentAt) - Date.parse(b.sentAt) || a.id.localeCompare(b.id))
  return root ? [root, ...answers] : []
}

export function tagLabel(selection: TagSelection, tags: CleanupTag[]) {
  return 'name' in selection ? selection.name : tags.find(tag => tag.id === selection.id)?.name || 'Unknown tag'
}

export function timestampDay(value: string, timezone: string): string | null {
  if (!/(Z|[+-]\d{2}:\d{2})$/i.test(value) || !Number.isFinite(Date.parse(value))) return null
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(new Date(value))
  const part = (type: Intl.DateTimeFormatPartTypes) => parts.find(item => item.type === type)?.value
  return `${part('year')}-${part('month')}-${part('day')}`
}
