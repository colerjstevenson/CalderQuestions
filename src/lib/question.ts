import type { CleanupEntry, CleanupTag, CleanupWorkspace, TagSelection } from './api'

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
