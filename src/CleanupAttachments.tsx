import { useState } from 'react'
import type { CleanupAttachment, CleanupEntry } from './lib/api'

export function AttachmentList({ items, compact = false, download = false }: {
  items: CleanupAttachment[]; compact?: boolean; download?: boolean
}) {
  const [failed, setFailed] = useState<string[]>([])
  return <div className={`attachment-list ${compact ? 'compact' : ''}`}>
    {items.map(item => <div key={item.id} className="attachment-file">
      {/\.(png|jpe?g|gif|webp)$/i.test(item.name) && (failed.includes(item.id)
        ? <p className="small">Preview unavailable. Download the original below.</p>
        : <img src={`${item.url}?preview=1`} alt={item.name} loading="lazy"
          onError={() => setFailed(ids => [...ids, item.id])} />)}
      <a className="media-link" href={item.url} download={download ? item.name : undefined}>Download {item.name}</a>
    </div>)}
  </div>
}

export function AttachmentEditor({ items, entries, entry, disabled, onAssign, onUpload }: {
  items: CleanupAttachment[]; entries: CleanupEntry[]; entry: CleanupEntry
  disabled: boolean
  onAssign: (id: string, target: string) => void
  onUpload: (files: File[]) => void
}) {
  const [open, setOpen] = useState(false)
  const [search, setSearch] = useState('')
  const [filter, setFilter] = useState('unattached')
  const [moving, setMoving] = useState('')
  const [destination, setDestination] = useState('')
  const attached = items.filter(item => item.entry === entry.id)
  const existing = items.filter(item => item.entry !== entry.id
    && (filter === 'all' || !item.entry)
    && item.name.toLowerCase().includes(search.toLowerCase()))
  const entryMap = new Map(entries.map(item => [item.id, item]))
  return <section className="entry-attachments" aria-label="Entry attachments">
    <h3>Attachments ({attached.length})</h3>
    <button className="secondary" disabled={disabled} onClick={() => setOpen(value => !value)}>
      {open ? 'Close attachment picker' : 'Attach existing file'}
    </button>
    <label className="upload-control">Upload files to this {entry.kind}
      <input type="file" multiple disabled={disabled} onChange={event => {
        const files = Array.from(event.target.files || [])
        if (files.length) onUpload(files)
        event.target.value = ''
      }} />
    </label>
    {!attached.length && <p className="small muted">No files attached.</p>}
    {attached.map(item => <div className="attachment-assignment" key={item.id}>
      <AttachmentList items={[item]} />
      <button className="secondary" disabled={disabled}
        onClick={() => onAssign(item.id, '')}>Detach {item.name}</button>
      <button className="secondary" disabled={disabled} onClick={() => {
        setMoving(item.id); setDestination('')
      }}>Move {item.name}</button>
      {moving === item.id && <div>
        <label>Move file to<select value={destination} onChange={event => setDestination(event.target.value)}>
          <option value="">Choose question or answer...</option>
          {entries.filter(target => !target.excluded && target.id !== entry.id).map(target =>
            <option key={target.id} value={target.id}>
              {target.kind} · {target.day} · {target.text || 'Attachment-only entry'}
            </option>)}
        </select></label>
        <button disabled={disabled || !destination}
          onClick={() => onAssign(item.id, destination)}>Move file</button>
        <button className="secondary" onClick={() => setMoving('')}>Cancel move</button>
      </div>}
    </div>)}
    {open && <div className="attachment-picker">
      <label>Search files<input value={search} onChange={event => setSearch(event.target.value)} /></label>
      <label>Show files<select value={filter} onChange={event => setFilter(event.target.value)}>
        <option value="unattached">Unattached files</option><option value="all">All other files</option>
      </select></label>
      <p className="small muted">Choosing an assigned file moves only that file, not its original message.</p>
      <div className="attachment-options">
        {existing.map(item => <article key={item.id} className="attachment-assignment">
          <AttachmentList items={[item]} compact />
          <p className="small">{item.entry
            ? `Attached to: ${entryMap.get(item.entry)?.text || 'Attachment-only entry'}` : 'Unattached'}</p>
          <button disabled={disabled} onClick={() => onAssign(item.id, entry.id)}>
            {item.entry ? 'Move here' : 'Attach here'}: {item.name}
          </button>
        </article>)}
      </div>
      {!existing.length && <p>No files match this view. Try all files or upload a new file.</p>}
    </div>}
  </section>
}
