import { useEffect, useRef, useState } from 'react'
import { useAuth } from './auth/useAuth'
import { AttachmentEditor, AttachmentList } from './CleanupAttachments'
import { PngExportDialog } from './PngExportDialog'
import { QuestionTags } from './QuestionTags'
import { ApiError, getCleanup, saveQuestion } from './lib/api'
import type { CleanupEntry, CleanupWorkspace, TagSelection } from './lib/api'
import { questionEntries, tagLabel, timestampDay } from './lib/question'

export function QuestionDetail({ id, workspace, onAccept, onBack, onStateChange, backLabel = 'Back to list' }: {
  id: string; workspace: CleanupWorkspace
  onAccept: (workspace: CleanupWorkspace) => void; onBack: () => void
  onStateChange: (dirty: boolean, saving: boolean) => void
  backLabel?: string
}) {
  const auth = useAuth()
  const question = workspace.entries.find(entry => entry.id === id && entry.kind === 'question')
  const [baseline, setBaseline] = useState(workspace)
  const [editing, setEditing] = useState(false)
  const [entries, setEntries] = useState<CleanupEntry[]>([])
  const [assignments, setAssignments] = useState<Record<string, string>>({})
  const [uploads, setUploads] = useState<{ file: File; entry: string }[]>([])
  const [favorite, setFavorite] = useState(false)
  const [tags, setTags] = useState<TagSelection[]>([])
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [progress, setProgress] = useState<number | null>(null)
  const [exporting, setExporting] = useState(false)
  const [answer, setAnswer] = useState('')
  const saving = useRef(false)
  const nextAnswerId = useRef(0)
  const initialEntries = questionEntries(baseline, id)
  const baselineQuestion = baseline.entries.find(entry => entry.id === id)
  const dirty = editing && (
    JSON.stringify(entries) !== JSON.stringify(initialEntries)
    || Object.entries(assignments).some(([key, target]) => baseline.attachments.find(item => item.id === key)?.entry !== target)
    || uploads.length > 0 || favorite !== baselineQuestion?.favorite
    || JSON.stringify(tags) !== JSON.stringify((baselineQuestion?.tags || []).map(tag => ({ id: tag })))
  )
  const busy = progress !== null
  useEffect(() => { onStateChange(dirty, busy) }, [dirty, busy, onStateChange])
  useEffect(() => () => onStateChange(false, false), [onStateChange])

  function begin() {
    if (!question) return
    setBaseline(workspace)
    setEntries(questionEntries(workspace, id).map(entry => ({ ...entry })))
    setFavorite(question.favorite)
    setTags(question.tags.map(tag => ({ id: tag })))
    setAssignments({}); setUploads([]); setError(''); setNotice(''); setEditing(true)
  }
  function discard() {
    if (busy || (dirty && !window.confirm('Discard all unsaved changes, including tags and files?'))) return
    setEditing(false); setUploads([]); setAssignments({}); setError(''); setNotice('')
  }
  function failure(reason: unknown) {
    if (reason instanceof ApiError && reason.status === 401) auth.expire()
    else setError(reason instanceof Error ? reason.message : 'Could not save this question.')
  }
  async function save() {
    if (!auth.session || saving.current) return
    if (entries.some(entry => !timestampDay(entry.sentAt, baseline.timezone))) {
      setError('Each sent timestamp must be valid and include Z or a timezone offset, for example 2026-03-08T12:00:00+00:00.')
      return
    }
    saving.current = true; setProgress(0); setError(''); setNotice('')
    try {
      const savedEntryIds = new Set(baseline.entries.map(entry => entry.id))
      const next = await saveQuestion({
        id, revision: baseline.revision,
        entries: entries.filter(entry => savedEntryIds.has(entry.id))
          .map(({ id, text, day, sentAt, excluded, parent }) => ({ id, text, day, sentAt, excluded, parent })),
        newAnswers: entries.filter(entry => !savedEntryIds.has(entry.id))
          .map(({ id, text, day, sentAt }) => ({ id, text, day, sentAt })),
        attachments: Object.entries(assignments)
          .filter(([key, entry]) => baseline.attachments.find(item => item.id === key)?.entry !== entry)
          .map(([id, entry]) => ({ id, entry })),
        uploads: uploads.map(item => item.entry), favorite, tags,
      }, auth.session.csrfToken, uploads.map(item => item.file), setProgress)
      onAccept(next); setEditing(false); setUploads([]); setAssignments({}); setNotice('Question saved.')
    } catch (reason) { failure(reason) }
    finally { saving.current = false; setProgress(null) }
  }
  async function reload() {
    if (saving.current || (dirty && !window.confirm('Discard all unsaved changes and reload the saved question?'))) return
    saving.current = true; setProgress(0); setError('')
    try {
      onAccept(await getCleanup()); setEditing(false); setUploads([]); setAssignments({}); setNotice('Saved question reloaded.')
    } catch (reason) { failure(reason) }
    finally { saving.current = false; setProgress(null) }
  }
  function change(entryId: string, changes: Partial<CleanupEntry>) {
    setEntries(old => old.map(entry => entry.id === entryId ? { ...entry, ...changes } : entry))
  }
  function addAnswer() {
    nextAnswerId.current += 1
    const day = question?.day || ''
    setEntries(old => [...old, {
      id: `draft-answer-${nextAnswerId.current}`, kind: 'answer', parent: id, text: '',
      sentAt: `${day}T12:00:00+00:00`, day, excluded: false, favorite: false, tags: [],
    }])
  }
  const displayed = editing ? entries : questionEntries(workspace, id)
  const allEntries = [
    ...(editing ? baseline : workspace).entries.map(entry =>
      entries.find(draft => editing && draft.id === entry.id) || entry),
    ...(editing ? entries.filter(draft => !baseline.entries.some(entry => entry.id === draft.id)) : []),
  ]
  const attachments = (editing ? baseline : workspace).attachments.map(item =>
    editing && item.id in assignments ? { ...item, entry: assignments[item.id] } : item)
  const activeQuestion = displayed.find(entry => entry.id === id)

  return <section className="cleanup question-detail">
    <div className="section-title detail-heading">
      <button className="secondary" disabled={busy} onClick={onBack}>{backLabel}</button>
      <div className="entry-actions">
        {question && (!editing ? <button onClick={begin}>Edit</button> : <>
          <button disabled={busy || !dirty} onClick={() => void save()}>Save</button>
          <button className="secondary" disabled={busy} onClick={discard}>Discard</button>
        </>)}
      </div>
    </div>
    <h2>Question details</h2>
    <p className="muted">Workspace timezone: {workspace.timezone}. IDs and imported originals are read-only.</p>
    {error && <div role="alert" className="error"><p>{error}</p>
      <button className="secondary" disabled={busy} onClick={() => void reload()}>Reload saved question</button>
    </div>}
    {notice && <p role="status" className="success">{notice}</p>}
    {busy && <p role="status">Saving: {progress}%. {progress === 100 ? 'Finishing save on this PC...' : 'Keep this page open.'}</p>}
    {!question && <p role="alert">This question does not exist in your workspace. Return to the list or reload the workspace.</p>}
    {question && <fieldset disabled={busy}>
      <div className="panel">
        {editing ? <>
          <label className="raw-check"><input type="checkbox" checked={favorite}
            onChange={event => setFavorite(event.target.checked)} /> Favorite question</label>
          <QuestionTags tags={baseline.tags} selected={tags} disabled={busy} onAdd={selection => {
            setTags(old => old.some(tag => JSON.stringify(tag) === JSON.stringify(selection)) ? old : [...old, selection])
            return true
          }} onRemove={selection => setTags(old => old.filter(tag => tag !== selection))} />
        </> : <>
          <p>{question.favorite ? 'Favorite question' : 'Not a favorite'}</p>
          <p>Tags: {question.tags.map(tag => tagLabel({ id: tag }, workspace.tags)).join(', ') || 'None'}</p>
          <button className="secondary" onClick={() => setExporting(true)}>Export PNG</button>
        </>}
      </div>
      {displayed.map(entry => <article className={`panel ${entry.excluded ? 'excluded' : ''}`}
        key={entry.id} aria-label={entry.id === id ? 'Question' : `Answer ${entry.text || entry.id}`}>
        <h3>{entry.id === id ? 'Your question' : 'His answer'}{entry.excluded ? ' (excluded)' : ''}</h3>
        <p className="muted small">ID: {entry.id}</p>
        {editing ? <>
          <label>Text<textarea rows={6} value={entry.text}
            onChange={event => change(entry.id, { text: event.target.value })} /></label>
          <label>Assigned date<input type="date" value={entry.day}
            onChange={event => change(entry.id, { day: event.target.value })} /></label>
          <label>Sent timestamp (with timezone)<input value={entry.sentAt} onChange={event => {
            const sentAt = event.target.value
            const day = timestampDay(sentAt, baseline.timezone)
            change(entry.id, { sentAt, ...(day ? { day } : {}) })
          }} /></label>
          <p className="small muted">Changing the timestamp updates the date in {baseline.timezone}.</p>
          <label className="raw-check"><input type="checkbox" checked={!entry.excluded}
            onChange={event => change(entry.id, { excluded: !event.target.checked })} /> Include in collection</label>
          {entry.kind === 'answer' && (initialEntries.some(item => item.id === entry.id) ? <label>Answer belongs to
            <select value={entry.parent} onChange={event => change(entry.id, { parent: event.target.value })}>
              <option value="">Unmatched</option>
              {allEntries.filter(item => item.kind === 'question' && (!item.excluded || item.id === id)).map(item =>
                <option key={item.id} value={item.id}>{item.day} - {item.text || 'Attachment-only question'}</option>)}
            </select>
          </label> : <button className="secondary" onClick={() => {
            setEntries(old => old.filter(item => item.id !== entry.id))
            setUploads(old => old.filter(item => item.entry !== entry.id))
            setAssignments(old => Object.fromEntries(Object.entries(old).filter(([key, target]) =>
              target !== entry.id && baseline.attachments.find(item => item.id === key)?.entry !== entry.id)))
          }}>Undo adding answer</button>)}
          <AttachmentEditor items={attachments} entries={allEntries} entry={entry} disabled={busy || entry.excluded}
            onAssign={(attachment, target) => setAssignments(old => ({ ...old, [attachment]: target }))}
            onUpload={files => setUploads(old => [...old, ...files.map(file => ({ file, entry: entry.id }))])} />
          {uploads.map((item, index) => item.entry === entry.id && <p key={index}>
            Pending upload: {item.file.name} ({item.file.size} bytes)
            <button className="secondary" onClick={() => setUploads(old => old.filter((_, position) => position !== index))}>
              Remove pending file
            </button>
          </p>)}
        </> : <>
          <p className="message-text">{entry.text || 'Attachment-only entry'}</p>
          <dl><dt>Assigned date</dt><dd>{entry.day}</dd>
            <dt>Sent timestamp</dt><dd>{entry.sentAt}</dd>
            <dt>Included</dt><dd>{entry.excluded ? 'No' : 'Yes'}</dd>
            {entry.kind === 'answer' && <><dt>Question ID</dt><dd>{entry.parent || 'Unmatched'}</dd></>}
          </dl>
          <AttachmentList items={attachments.filter(item => item.entry === entry.id)} />
          {attachments.filter(item => item.entry === entry.id).map(item =>
            <p className="muted small" key={item.id}>{item.name} - ID: {item.id} - {item.byteSize ?? 'Unknown'} bytes
              {item.source ? ` - Source message ID: ${item.source}` : ' - Manually uploaded'}</p>)}
        </>}
        <details><summary>Imported originals (read-only)</summary>
          {(editing ? baseline : workspace).messages.filter(raw => raw.entry === entry.id).map(raw =>
            <div className="raw-message" key={raw.id}>
              <p>ID: {raw.id} · Source: {raw.namespace} / {raw.sourceId}</p>
              <p>Original timestamp: {raw.original.timestamp || 'Unavailable'}</p>
              <p>Sender: {raw.original.invalid_direction || raw.original.is_from_me === undefined ? 'Unknown'
                : raw.original.is_from_me ? 'You' : 'Him'}</p>
              <p className="message-text">{raw.original.text || 'No original text retained.'}</p>
              <p>Source excluded: {raw.excluded ? 'Yes' : 'No'} · Recovery required: {raw.original.recovery_required ? 'Yes' : 'No'}</p>
              <p>Review flags: {raw.issues.join(', ') || 'None'}</p>
              <p>Pairing: {raw.pairing?.status || 'Unavailable'} {raw.pairing?.question || ''}</p>
              {raw.media.map(item => <a className="media-link" key={item.url} href={item.url}>Download original {item.name}</a>)}
            </div>)}
          {!(editing ? baseline : workspace).messages.some(raw => raw.entry === entry.id) && <p>Manually added entry. No imported originals.</p>}
        </details>
      </article>)}
      {displayed.length === 1 && <p className="muted">No linked answers.</p>}
      {editing && <div className="panel">
        <button type="button" className="secondary" disabled={!activeQuestion || !!activeQuestion.excluded}
          onClick={addAnswer}>Add new answer</button>
        <label>Attach unmatched answer<select value={answer} onChange={event => setAnswer(event.target.value)}>
          <option value="">Choose an answer...</option>
          {baseline.entries.filter(entry => entry.kind === 'answer' && !entry.parent && !entry.excluded
            && !entries.some(item => item.id === entry.id)).map(entry =>
            <option key={entry.id} value={entry.id}>{entry.day} - {entry.text || 'Attachment-only answer'}</option>)}
        </select></label>
        <button disabled={!answer || !!activeQuestion?.excluded} onClick={() => {
          const entry = baseline.entries.find(item => item.id === answer)
          if (entry) setEntries(old => [...old, { ...entry, parent: id }])
          setAnswer('')
        }}>Attach answer</button>
      </div>}
    </fieldset>}
    {exporting && question && <PngExportDialog question={question} entries={workspace.entries}
      attachments={workspace.attachments} timezone={workspace.timezone} onClose={() => setExporting(false)} />}
  </section>
}
