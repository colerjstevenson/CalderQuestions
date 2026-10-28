import { useState } from 'react'
import type { CleanupTag, TagSelection } from './lib/api'
import { tagLabel } from './lib/question'

export function QuestionTags({ tags, selected, disabled, onAdd, onRemove }: {
  tags: CleanupTag[]; selected: TagSelection[]; disabled: boolean
  onAdd: (tag: TagSelection) => boolean | Promise<boolean>
  onRemove: (tag: TagSelection) => void
}) {
  const [name, setName] = useState('')
  const [error, setError] = useState('')
  return <div className="question-tags">
    <div className="tag-chips">{selected.map((tag, index) => <span className="tag-chip" key={index}>
      {tagLabel(tag, tags)}
      <button type="button" className="secondary" disabled={disabled}
        aria-label={`Remove tag ${tagLabel(tag, tags)}`} onClick={() => onRemove(tag)}>Remove</button>
    </span>)}</div>
    <label>Apply existing tag<select value="" disabled={disabled} onChange={event => {
      if (event.target.value) void onAdd({ id: event.target.value })
    }}>
      <option value="">Choose a tag...</option>
      {tags.filter(tag => !selected.some(item => 'id' in item && item.id === tag.id))
        .map(tag => <option key={tag.id} value={tag.id}>{tag.name}</option>)}
    </select></label>
    <form className="tag-create" onSubmit={event => {
      event.preventDefault()
      const trimmed = name.trim()
      if (!trimmed || Array.from(trimmed).length > 50) {
        setError('Tag names must contain 1 to 50 characters.'); return
      }
      setError('')
      const existing = tags.find(tag => tag.name.toLowerCase() === trimmed.toLowerCase())
      void Promise.resolve(onAdd(existing ? { id: existing.id } : { name: trimmed })).then(saved => {
        if (saved) setName('')
      })
    }}>
      <label>New tag<input value={name} disabled={disabled} onChange={event => setName(event.target.value)} /></label>
      <button className="secondary" disabled={disabled || !name.trim()} type="submit">Create and apply tag</button>
    </form>
    {error && <p role="alert" className="error">{error}</p>}
  </div>
}
