import { forceCollide, forceLink, forceManyBody, forceSimulation, forceX, forceY } from 'd3-force'
import type { SimulationLinkDatum, SimulationNodeDatum } from 'd3-force'
import type { CleanupEntry, CleanupTag } from './api'

export interface MapState {
  search: string
  tags: string[]
  view: 'network' | 'intersections'
  intersection: string | null
  viewport: { x: number; y: number; zoom: number }
}

export const initialMapState = (): MapState => ({
  search: '', tags: [], view: 'network', intersection: null, viewport: { x: 0, y: 0, zoom: 1 },
})

const compare = (a: string, b: string) => a < b ? -1 : a > b ? 1 : 0
export const combinationKey = (tags: string[]) => JSON.stringify(tags)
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
  const combinations = new Map<string, { key: string; tags: string[]; questions: CleanupEntry[] }>()
  for (const question of questions) {
    for (const id of question.tags) counts.set(id, (counts.get(id) || 0) + 1)
    const key = combinationKey(question.tags)
    const group = combinations.get(key) || { key, tags: question.tags, questions: [] }
    group.questions.push(question)
    combinations.set(key, group)
  }
  return {
    eligible, questions, activeTags,
    tags: availableTags.map(tag => ({ ...tag, count: counts.get(tag.id) || 0, total: eligibleCounts.get(tag.id)! })),
    intersections: [...combinations.values()].sort((a, b) =>
      b.questions.length - a.questions.length || compare(a.key, b.key)),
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
