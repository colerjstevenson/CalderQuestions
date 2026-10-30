import type { CleanupAttachment, CleanupEntry, CleanupTag } from './api'

export interface StaticLibrary {
  version: 1
  exportedAt: string
  timezone: string
  entries: CleanupEntry[]
  attachments: CleanupAttachment[]
  tags: CleanupTag[]
}

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

function strings(value: unknown): value is string[] {
  return Array.isArray(value) && value.every(item => typeof item === 'string')
}

export function parseStaticLibrary(value: unknown, base: string): StaticLibrary {
  const invalid = () => new Error('Invalid static library. Export the collection again and rebuild the static site.')
  if (!record(value) || value.version !== 1 || typeof value.exportedAt !== 'string'
    || !Number.isFinite(Date.parse(value.exportedAt)) || typeof value.timezone !== 'string'
    || !Array.isArray(value.entries) || !Array.isArray(value.attachments) || !Array.isArray(value.tags)) throw invalid()
  try { new Intl.DateTimeFormat('en', { timeZone: value.timezone }) } catch { throw invalid() }
  const tags = value.tags.map((tag: unknown): CleanupTag => {
    if (!record(tag) || typeof tag.id !== 'string' || typeof tag.name !== 'string') throw invalid()
    if (tag.description !== undefined && typeof tag.description !== 'string') throw invalid()
    return { id: tag.id, name: tag.name, description: tag.description ?? '' }
  })
  const tagIds = new Set(tags.map(tag => tag.id))
  const entries = value.entries.map((entry: unknown): CleanupEntry => {
    if (!record(entry) || typeof entry.id !== 'string' || !entry.id
      || (entry.kind !== 'question' && entry.kind !== 'answer')
      || typeof entry.parent !== 'string' || typeof entry.text !== 'string'
      || typeof entry.sentAt !== 'string' || !Number.isFinite(Date.parse(entry.sentAt))
      || typeof entry.day !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(entry.day)
      || entry.excluded !== false || typeof entry.favorite !== 'boolean'
      || !strings(entry.tags) || !entry.tags.every(id => tagIds.has(id))) throw invalid()
    return {
      id: entry.id, kind: entry.kind, parent: entry.parent, text: entry.text,
      sentAt: entry.sentAt, day: entry.day, excluded: false,
      favorite: entry.favorite, tags: entry.tags,
    }
  })
  const ids = new Set(entries.map(entry => entry.id))
  const questions = new Set(entries.filter(entry => entry.kind === 'question').map(entry => entry.id))
  if (ids.size !== entries.length || tagIds.size !== tags.length || entries.some(entry =>
    entry.kind === 'question' ? entry.parent !== '' : !questions.has(entry.parent))) throw invalid()
  const attachments = value.attachments.map((file: unknown): CleanupAttachment => {
    if (!record(file) || typeof file.id !== 'string' || typeof file.entry !== 'string'
      || !ids.has(file.entry) || typeof file.name !== 'string'
      || typeof file.byteSize !== 'number' || !Number.isSafeInteger(file.byteSize) || file.byteSize < 0
      || typeof file.url !== 'string' || !/^media\/[a-f0-9-]+\.(png|jpe?g|gif|webp|bin)$/.test(file.url)) throw invalid()
    return { id: file.id, entry: file.entry, source: '', name: file.name,
      byteSize: file.byteSize, url: new URL(file.url, base).href }
  })
  return { version: 1, exportedAt: value.exportedAt, timezone: value.timezone, entries, attachments, tags }
}

export async function loadStaticLibrary(): Promise<StaticLibrary> {
  const base = new URL(import.meta.env.BASE_URL, window.location.href).href
  const response = await fetch(new URL('library.json', base))
  if (!response.ok) throw new Error(`Could not load the static collection (${response.status}). Check that library.json was deployed with the site.`)
  return parseStaticLibrary(await response.json(), base)
}
