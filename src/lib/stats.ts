import type { CleanupEntry, CleanupTag } from './api'

export function wordCount(text: string): number {
  return text.split(/\s+/u).filter(word => /[\p{L}\p{N}]/u.test(word)).length
}

export function calendarDate(year: number, month: number, day: number): Date {
  const date = new Date(0)
  date.setUTCFullYear(year, month, day)
  return date
}

export function monthDays(year: number, month: number) {
  return {
    offset: calendarDate(year, month, 1).getUTCDay(),
    count: calendarDate(year, month + 1, 0).getUTCDate(),
  }
}

function lengths(entries: CleanupEntry[], shortestRequiresWords = false) {
  const measured = entries.map(entry => ({ entry, words: wordCount(entry.text) }))
    .sort((a, b) => a.entry.day.localeCompare(b.entry.day)
      || Date.parse(a.entry.sentAt) - Date.parse(b.entry.sentAt) || a.entry.id.localeCompare(b.entry.id))
  const total = measured.reduce((sum, item) => sum + item.words, 0)
  const maximum = measured.reduce((max, item) => Math.max(max, item.words), 0)
  const width = 5
  const histogram = measured.length ? Array.from({ length: Math.floor(maximum / width) + 1 }, (_, index) => ({
    min: index * width, max: (index + 1) * width - 1, count: 0,
  })) : []
  for (const item of measured) histogram[Math.floor(item.words / width)]!.count++
  function extreme(longest: boolean) {
    const candidates = !longest && shortestRequiresWords ? measured.filter(item => item.words > 0) : measured
    if (!candidates.length) return null
    const words = candidates.reduce((value, item) =>
      longest ? Math.max(value, item.words) : Math.min(value, item.words), candidates[0]!.words)
    const matches = candidates.filter(item => item.words === words)
    return { ...matches[0]!, ties: matches.length }
  }
  return { total, average: entries.length ? total / entries.length : null,
    shortest: extreme(false), longest: extreme(true), histogram }
}

export function collectionStats(entries: CleanupEntry[], tags: CleanupTag[], hidden?: Set<string>) {
  const questions = entries.filter(entry => entry.kind === 'question' && !entry.excluded)
    .sort((a, b) => a.day.localeCompare(b.day) || a.sentAt.localeCompare(b.sentAt) || a.id.localeCompare(b.id))
  const questionIds = new Set(questions.map(question => question.id))
  const answers = entries.filter(entry => entry.kind === 'answer' && !entry.excluded && questionIds.has(entry.parent))
  const answersByQuestion = new Map<string, CleanupEntry[]>()
  for (const answer of answers) {
    const group = answersByQuestion.get(answer.parent) || []
    group.push(answer)
    answersByQuestion.set(answer.parent, group)
  }
  const days = new Map<string, { questions: CleanupEntry[]; answers: number; unanswered: number }>()
  for (const question of questions) {
    const day = days.get(question.day) || { questions: [], answers: 0, unanswered: 0 }
    const count = answersByQuestion.get(question.id)?.length || 0
    day.questions.push(question)
    day.answers += count
    if (!count) day.unanswered++
    days.set(question.day, day)
  }
  const answered = questions.filter(question => answersByQuestion.has(question.id)).length
  const tagCounts = [...tags.map(tag => ({ id: tag.id, name: tag.name, questions: 0, answers: 0 })),
    { id: '', name: 'Untagged', questions: 0, answers: 0 }]
  const tagMap = new Map(tagCounts.map(tag => [tag.id, tag]))
  for (const question of questions) {
    for (const id of new Set(question.tags.length ? question.tags : [''])) {
      const tag = tagMap.get(id)
      if (tag) {
        tag.questions++
        tag.answers += answersByQuestion.get(question.id)?.length || 0
      }
    }
  }
  return {
    questions, answers, answered, unanswered: questions.length - answered, days, answersByQuestion,
    answerRate: questions.length ? answered / questions.length * 100 : null,
    averageAnswers: questions.length ? answers.length / questions.length : null,
    questionWords: lengths(questions.filter(question => !hidden?.has(question.id))),
    answerWords: lengths(answers.filter(answer => !hidden?.has(answer.parent)), true),
    tags: tagCounts.filter(tag => tag.questions || !tag.id),
  }
}

export type CollectionStats = ReturnType<typeof collectionStats>

export function statsYears(stats: CollectionStats, timezone: string): number[] {
  const years = stats.questions.map(question => Number(question.day.slice(0, 4)))
  if (!years.length) return [Number(new Intl.DateTimeFormat('en', { timeZone: timezone, year: 'numeric' }).format(new Date()))]
  const first = years[0]!
  const last = years[years.length - 1]!
  return Array.from({ length: last - first + 1 }, (_, index) => first + index)
}

export function monthlyStats(stats: CollectionStats, year: number) {
  const months = Array.from({ length: 12 }, () => ({ questions: 0, answers: 0, unanswered: 0 }))
  for (const [day, counts] of stats.days) {
    if (Number(day.slice(0, 4)) !== year) continue
    const month = months[Number(day.slice(5, 7)) - 1]!
    month.questions += counts.questions.length
    month.answers += counts.answers
    month.unanswered += counts.unanswered
  }
  return months
}

export function unansweredByMonth(stats: CollectionStats) {
  const first = stats.questions[0]?.day.slice(0, 7)
  const last = stats.questions.at(-1)?.day.slice(0, 7)
  if (!first || !last) return []
  const months: { month: string; count: number }[] = []
  for (let year = Number(first.slice(0, 4)); year <= Number(last.slice(0, 4)); year++) {
    for (const [index, counts] of monthlyStats(stats, year).entries()) {
      const month = `${String(year).padStart(4, '0')}-${String(index + 1).padStart(2, '0')}`
      if (month >= first && month <= last) months.push({ month, count: counts.unanswered })
    }
  }
  return months
}
