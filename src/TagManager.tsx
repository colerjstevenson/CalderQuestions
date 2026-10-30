import { useCallback, useEffect, useState } from 'react'
import type { FormEvent } from 'react'
import { useAuth } from './auth/useAuth'
import { ApiError, getCleanup, saveCleanup } from './lib/api'
import type { CleanupTag, CleanupWorkspace } from './lib/api'
import './Cleanup.css'

interface TagForm {
  name: string
  description: string
}

const emptyForm = (): TagForm => ({ name: '', description: '' })

export function TagManager({ onStateChange }: {
  onStateChange?: (dirty: boolean, saving: boolean) => void
}) {
  const auth = useAuth()
  const [workspace, setWorkspace] = useState<CleanupWorkspace | null>(null)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [busy, setBusy] = useState(false)
  const [createForm, setCreateForm] = useState(emptyForm)
  const [editing, setEditing] = useState<CleanupTag | null>(null)
  const [editForm, setEditForm] = useState<TagForm>(emptyForm)
  const dirty = Boolean(createForm.name || createForm.description
    || (editing && (editForm.name !== editing.name || editForm.description !== editing.description)))

  function formIsDirty(create = createForm, active = editing, draft = editForm) {
    return Boolean(create.name || create.description
      || (active && (draft.name !== active.name || draft.description !== active.description)))
  }

  function changeCreateForm(next: TagForm) {
    setCreateForm(next)
    onStateChange?.(formIsDirty(next), busy)
  }

  function changeEditForm(next: TagForm) {
    setEditForm(next)
    onStateChange?.(formIsDirty(createForm, editing, next), busy)
  }

  const expire = auth.expire
  const csrfToken = auth.session?.csrfToken
  const failure = useCallback((reason: unknown) => {
    if (reason instanceof ApiError && reason.status === 401) expire()
    else setError(reason instanceof Error ? reason.message : 'Tag management failed.')
  }, [expire])

  const reload = useCallback(async () => {
    setError('')
    try {
      setWorkspace(await getCleanup())
    } catch (reason) {
      failure(reason)
    }
  }, [failure])

  useEffect(() => {
    let active = true
    void getCleanup().then(next => {
      if (active) setWorkspace(next)
    }, reason => {
      if (active) failure(reason)
    })
    return () => { active = false }
  }, [failure])

  async function save(changes: Record<string, unknown>, success: string) {
    if (!workspace || !csrfToken || busy) return
    setBusy(true)
    onStateChange?.(dirty, true)
    setError('')
    setNotice('')
    try {
      setWorkspace(await saveCleanup(workspace.revision, csrfToken, changes))
      setNotice(success)
      return true
    } catch (reason) {
      failure(reason)
      return false
    } finally {
      setBusy(false)
      onStateChange?.(dirty, false)
    }
  }

  function valid(form: TagForm) {
    if (!form.name.trim() || Array.from(form.name.trim()).length > 50) {
      setError('Tag names must contain 1 to 50 characters.')
      return false
    }
    if (form.description.length > 500) {
      setError('Tag descriptions must contain at most 500 characters.')
      return false
    }
    return true
  }

  async function createTag(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!valid(createForm)) return
    const saved = await save({
      action: 'tag-create', name: createForm.name.trim(), description: createForm.description.trim(),
    }, 'Tag created.')
    if (saved) {
      setCreateForm(emptyForm())
      onStateChange?.(formIsDirty(emptyForm()), false)
    }
  }

  async function updateTag(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!editing || !valid(editForm)) return
    const saved = await save({
      action: 'tag-update', id: editing.id,
      name: editForm.name.trim(), description: editForm.description.trim(),
    }, 'Tag updated.')
    if (saved) {
      setEditing(null)
      setEditForm(emptyForm())
      onStateChange?.(formIsDirty(createForm, null, emptyForm()), false)
    }
  }

  async function deleteTag(tag: CleanupTag) {
    if (!window.confirm(`Delete "${tag.name}" and remove it from ${tag.questionCount || 0} questions? The questions will remain.`)) return
    await save({ action: 'tag-delete', id: tag.id }, 'Tag deleted.')
  }

  if (!workspace) return <section className="cleanup">
    {error ? <><p role="alert" className="error">{error}</p>
      <button className="secondary" disabled={busy} onClick={() => void reload()}>Retry</button></>
      : <p role="status">Opening tag manager...</p>}
  </section>

  return <section className="cleanup">
    <h2>Manage tags</h2>
    <p className="muted">Create reusable tags, update their names and descriptions, or remove tags from your questions.</p>
    {error && <div role="alert" className="error">{error}
      <button className="secondary" disabled={busy} onClick={() => void reload()}>Reload workspace</button>
    </div>}
    {notice && <p role="status" className="success">{notice}</p>}
    {busy && <p role="status">Saving tag changes...</p>}
    <form className="panel" onSubmit={event => void createTag(event)}>
      <h3>Create a tag</h3>
      <label>Tag name<input maxLength={50} required value={createForm.name} disabled={busy}
        onChange={event => changeCreateForm({ ...createForm, name: event.target.value })} /></label>
      <label>Description <span className="muted small">(optional, up to 500 characters)</span>
        <textarea maxLength={500} value={createForm.description} disabled={busy}
          onChange={event => changeCreateForm({ ...createForm, description: event.target.value })} />
      </label>
      <button disabled={busy || !createForm.name.trim()}>Create tag</button>
    </form>

    <h3>Existing tags ({workspace.tags.length})</h3>
    {!workspace.tags.length && <p>No tags yet. Create a tag above or add one to a question.</p>}
    {workspace.tags.map(tag => <article className="panel" key={tag.id}>
      {editing?.id === tag.id ? <form onSubmit={event => void updateTag(event)}>
        <label>Tag name<input maxLength={50} required value={editForm.name} disabled={busy}
          onChange={event => changeEditForm({ ...editForm, name: event.target.value })} /></label>
        <label>Description <span className="muted small">(optional, up to 500 characters)</span>
          <textarea maxLength={500} value={editForm.description} disabled={busy}
            onChange={event => changeEditForm({ ...editForm, description: event.target.value })} />
        </label>
        <div className="workspace-nav">
          <button disabled={busy}>Save changes</button>
          <button className="secondary" type="button" disabled={busy} onClick={() => {
            setEditing(null)
            setEditForm(emptyForm())
            onStateChange?.(formIsDirty(createForm, null, emptyForm()), busy)
          }}>Cancel</button>
        </div>
      </form> : <>
        <div className="collection-card-heading">
          <h3>{tag.name}</h3>
          <span className="muted small">{tag.questionCount || 0} questions</span>
        </div>
        <p>{tag.description || <span className="muted">No description</span>}</p>
        <div className="workspace-nav">
          <button className="secondary" disabled={busy} onClick={() => {
            setEditing(tag)
            setEditForm({ name: tag.name, description: tag.description })
            setError('')
            setNotice('')
          }}>Edit</button>
          <button className="secondary" disabled={busy} onClick={() => void deleteTag(tag)}>Delete</button>
        </div>
      </>}
    </article>)}
  </section>
}
