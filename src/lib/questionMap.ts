import { forceCollide, forceLink, forceManyBody, forceSimulation, forceX, forceY } from 'd3-force'
import type { SimulationLinkDatum, SimulationNodeDatum } from 'd3-force'
import type { CleanupEntry, CleanupTag } from './api'

// A null tag means the synthetic Untagged group.
export type MapSelection =
  | { kind: 'pair'; a: string; b: string }
  | { kind: 'month'; tag: string | null; month: string }
  | { kind: 'group'; tag: string | null }

export interface MapState {
  search: string
  tags: string[]
  view: 'network' | 'cooccurrence' | 'timeline' | 'groups'
  selection: MapSelection | null
  viewport: { x: number; y: number; zoom: number }
}

export const initialMapState = (): MapState => ({
  search: '', tags: [], view: 'network', selection: null, viewport: { x: 0, y: 0, zoom: 1 },
})

const compare = (a: string, b: string) => a < b ? -1 : a > b ? 1 : 0
export const questionLabel = (question: CleanupEntry) => question.text || 'Attachment-only question'

export function questionMapData(entries: CleanupEntry[], tags: CleanupTag[], search = '', selected: string[] = []) {
  const privateIds = new Set(tags.filter(tag => tag.name.trim().toLowerCase() === 'private').map(tag => tag.id))
  const publicIds = new Set(tags.filter(tag => !privateIds.has(tag.id)).map(tag => tag.id))
  const eligible = entries.filter(entry => entry.kind === 'question' && !entry.excluded
    && !entry.tags.some(id => privateIds.has(id)))
    .map(question => ({ ...question, tags: [...new Set(question.tags.filter(id => publicIds.has(id)))].sort(compare) }))
    .sort((a, b) => compare(a.id, b.id))
  const eligibleCounts = new Map<string, number>()
  for (const question of eligible) {
    for (const id of question.tags) eligibleCounts.set(id, (eligibleCounts.get(id) || 0) + 1)
  }
  const availableTags = tags.filter(tag => eligibleCounts.has(tag.id))
    .sort((a, b) => compare(a.name.toLowerCase(), b.name.toLowerCase()) || compare(a.id, b.id))
  const availableIds = new Set(availableTags.map(tag => tag.id))
  const activeTags = selected.filter(id => availableIds.has(id))
  const query = search.trim().toLowerCase()
  const questions = eligible.filter(question => question.text.toLowerCase().includes(query)
    && activeTags.every(id => question.tags.includes(id)))
  const counts = new Map<string, number>()
  for (const question of questions) {
    for (const id of question.tags) counts.set(id, (counts.get(id) || 0) + 1)
  }
  return {
    eligible, questions, activeTags,
    tags: availableTags.map(tag => ({ ...tag, count: counts.get(tag.id) || 0, total: eligibleCounts.get(tag.id)! })),
  }
}

export type QuestionMapData = ReturnType<typeof questionMapData>
interface MapNode extends SimulationNodeDatum {
  id: string
  kind: 'tag' | 'question' | 'untagged'
  label: string
  question?: CleanupEntry
  tagId?: string
  x: number
  y: number
}
interface MapLink extends SimulationLinkDatum<MapNode> {
  source: MapNode
  target: MapNode
  synthetic: boolean
}

export function questionMapLayout(data: QuestionMapData) {
  const hubs: MapNode[] = data.tags.filter(tag => tag.count).map(tag => ({
    id: `tag:${tag.id}`, kind: 'tag', tagId: tag.id, label: tag.name, x: 0, y: 0,
  }))
  if (data.questions.some(question => !question.tags.length)) {
    hubs.push({ id: 'untagged', kind: 'untagged', label: 'Untagged', x: 0, y: 0 })
  }
  const radius = Math.max(220, hubs.length * 22, Math.sqrt(data.questions.length) * 11)
  hubs.forEach((hub, index) => {
    const angle = index * Math.PI * 2 / hubs.length - Math.PI / 2
    hub.x = Math.cos(angle) * radius
    hub.y = Math.sin(angle) * radius
    hub.fx = hub.x
    hub.fy = hub.y
  })
  const hubMap = new Map(hubs.map(hub => [hub.id, hub]))
  const nodes: MapNode[] = [...hubs]
  const links: MapLink[] = []
  data.questions.forEach((question, index) => {
    const targets = question.tags.length
      ? question.tags.map(id => hubMap.get(`tag:${id}`)!)
      : [hubMap.get('untagged')!]
    const x = targets.reduce((sum, hub) => sum + hub.x, 0) / targets.length
    const y = targets.reduce((sum, hub) => sum + hub.y, 0) / targets.length
    const angle = index * 2.399963229728653
    const spread = 12 * Math.sqrt(index + 1)
    const node: MapNode = { id: `question:${question.id}`, kind: 'question',
      question, label: questionLabel(question), x: x + Math.cos(angle) * spread, y: y + Math.sin(angle) * spread }
    nodes.push(node)
    for (const target of targets) links.push({ source: node, target, synthetic: !question.tags.length })
  })
  const simulation = forceSimulation(nodes).stop()
    .force('links', forceLink<MapNode, MapLink>(links).distance(85).strength(.12))
    .force('charge', forceManyBody<MapNode>().strength(node => node.kind === 'question' ? -12 : -90))
    .force('collision', forceCollide<MapNode>(node => node.kind === 'question' ? 8 : 55))
    .force('x', forceX<MapNode>(0).strength(.012))
    .force('y', forceY<MapNode>(0).strength(.012))
  simulation.tick(180)
  let minX = 0, minY = 0, maxX = 0, maxY = 0
  for (const node of nodes) {
    minX = Math.min(minX, node.x); minY = Math.min(minY, node.y)
    maxX = Math.max(maxX, node.x); maxY = Math.max(maxY, node.y)
  }
  minX -= 140; minY -= 100
  const width = Math.max(500, maxX + 140 - minX)
  const height = Math.max(400, maxY + 100 - minY)
  for (const node of nodes) { node.x -= minX; node.y -= minY }
  return { nodes, links, width, height }
}
export function cooccurrence(data: QuestionMapData) {
  const tags = data.tags.filter(tag => tag.count).sort((a, b) => b.count - a.count)
  const index = new Map(tags.map((tag, i) => [tag.id, i]))
  const cells = tags.map(() => tags.map(() => 0))
  for (const question of data.questions) {
    const ids = question.tags.map(id => index.get(id)!)
    for (const i of ids) for (const j of ids) cells[i]![j]!++
  }
  let max = 0
  cells.forEach((row, i) => row.forEach((value, j) => { if (i !== j) max = Math.max(max, value) }))
  return { tags, cells, max }
}

const nextMonth = (month: string) => {
  const [year, value] = month.split('-').map(Number) as [number, number]
  return value === 12 ? `${year + 1}-01` : `${year}-${String(value + 1).padStart(2, '0')}`
}

export function tagTimeline(data: QuestionMapData) {
  const days = data.questions.map(question => question.day.slice(0, 7)).sort(compare)
  const months: string[] = []
  if (days.length) for (let month = days[0]!; month <= days.at(-1)!; month = nextMonth(month)) months.push(month)
  const column = new Map(months.map((month, i) => [month, i]))
  const rows: { tag: string | null; name: string; cells: number[]; total: number }[] =
    data.tags.filter(tag => tag.count).map(tag => ({ tag: tag.id, name: tag.name, cells: months.map(() => 0), total: 0 }))
  const untagged = { tag: null, name: 'Untagged', cells: months.map(() => 0), total: 0 }
  const byTag = new Map(rows.map(row => [row.tag, row]))
  const totals = months.map(() => 0)
  for (const question of data.questions) {
    const i = column.get(question.day.slice(0, 7))!
    totals[i]!++
    for (const row of question.tags.length ? question.tags.map(id => byTag.get(id)!) : [untagged]) {
      row.cells[i]!++
      row.total++
    }
  }
  if (untagged.total) rows.push(untagged)
  const max = Math.max(0, ...rows.flatMap(row => row.cells))
  return { months, rows, totals, max }
}

// Each question is placed once, under its least common (most specific) tag.
export function tagGroups(data: QuestionMapData) {
  const order = new Map(data.tags.map((tag, i) => [tag.id, i]))
  const counts = new Map(data.tags.map(tag => [tag.id, tag.count]))
  const groups = new Map<string | null, { tag: string | null; name: string; questions: CleanupEntry[] }>()
  for (const question of data.questions) {
    const primary = question.tags.length ? [...question.tags].sort((a, b) =>
      counts.get(a)! - counts.get(b)! || order.get(a)! - order.get(b)!)[0]! : null
    const group = groups.get(primary) || { tag: primary, questions: [],
      name: primary === null ? 'Untagged' : data.tags[order.get(primary)!]!.name }
    group.questions.push(question)
    groups.set(primary, group)
  }
  return [...groups.values()].sort((a, b) => b.questions.length - a.questions.length
    || (a.tag === null ? 1 : b.tag === null ? -1 : order.get(a.tag)! - order.get(b.tag)!))
}

export function selectedQuestions(data: QuestionMapData, selection: MapSelection | null) {
  if (!selection) return data.questions
  if (selection.kind === 'pair') {
    return data.questions.filter(question => question.tags.includes(selection.a) && question.tags.includes(selection.b))
  }
  if (selection.kind === 'month') {
    return data.questions.filter(question => question.day.startsWith(`${selection.month}-`)
      && (selection.tag === null ? !question.tags.length : question.tags.includes(selection.tag)))
  }
  return tagGroups(data).find(group => group.tag === selection.tag)?.questions || []
}

export function selectionLabel(data: QuestionMapData, selection: MapSelection) {
  const name = (id: string | null) => id === null ? 'Untagged' : data.tags.find(tag => tag.id === id)?.name || 'Unknown tag'
  if (selection.kind === 'pair') {
    return selection.a === selection.b ? `Questions tagged ${name(selection.a)}`
      : `Questions tagged ${name(selection.a)} + ${name(selection.b)}`
  }
  if (selection.kind === 'month') return `${name(selection.tag)} questions in ${selection.month}`
  return `Questions grouped under ${name(selection.tag)}`
}
