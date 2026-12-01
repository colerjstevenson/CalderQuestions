import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useAuth } from './auth/useAuth'
import { ApiError, getCleanup, saveCleanup, uploadCleanup } from './lib/api'
import type { CleanupEntry, CleanupWorkspace, RawMessage, TagSelection } from './lib/api'
import { AttachmentEditor, AttachmentList } from './CleanupAttachments'
import { MatchingBoard } from './MatchingBoard'
import { PngExportDialog } from './PngExportDialog'
import { BatchPngExport } from './BatchPngExport'
import type { VisualExportData } from './AllVisualPngExport'
import { QuestionDetail } from './QuestionDetail'
import { Stats } from './Stats'
import { QuestionMap } from './QuestionMap'
import { initialMapState } from './lib/questionMap'
import { QuestionTags } from './QuestionTags'
import { matchesQuestion, sortQuestions } from './lib/question'
import type { QuestionSort } from './lib/question'
import { routeHash } from './workspaceRoute'
import type { WorkspaceView } from './workspaceRoute'
import './Cleanup.css'

type Draft = Pick<CleanupEntry, 'text' | 'day' | 'sentAt' | 'kind' | 'parent'>

function blank(day: string, parent = ''): Draft {
  // Noon UTC avoids ambiguous/nonexistent wall-clock times; users can edit the exact timestamp.
  return {
    text: '', day, sentAt: `${day}T12:00:00+00:00`,
    kind: parent ? 'answer' : 'question', parent,
  }
}

function today(timezone: string) {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit',
  }).format(new Date())
}

function nextQuestionDay(workspace: CleanupWorkspace, questions: CleanupEntry[]) {
  const missingDay = [...workspace.missingDays].sort()[0]
  if (missingDay) return missingDay
  const latestDay = questions.reduce((latest, question) => question.day > latest ? question.day : latest, '')
  if (!latestDay) return today(workspace.timezone)
  const next = new Date(`${latestDay}T00:00:00Z`)
  next.setUTCDate(next.getUTCDate() + 1)
  return next.toISOString().slice(0, 10)
}

function RawCard({ raw, checked, onCheck, group, replyQuestion, onOpenQuestion }: {
  raw: RawMessage; checked: boolean; onCheck: () => void; group?: string; replyQuestion?: string
  onOpenQuestion?: () => void
}) {
  const [failedPreviews, setFailedPreviews] = useState<string[]>([])
  return <article className={`raw-message ${raw.excluded ? 'excluded' : ''}`}>
    <label className="raw-check">
      <input type="checkbox" checked={checked} onChange={onCheck} />
      <span>#{raw.sourceId} · {raw.original.is_from_me === undefined || raw.original.invalid_direction ? 'Unknown sender'
        : raw.original.is_from_me ? 'Your question' : 'His answer'}</span>
    </label>
    <p className="muted small">{raw.original.timestamp
      ? new Date(raw.original.timestamp).toLocaleString() : 'Original date unavailable'}</p>
    <p className="message-text">{raw.original.text || (raw.original.recovery_required
      ? 'Not retained by the old exporter. Re-export to recover this message, or add its contents manually.'
      : 'No decoded text. Check attachments and review flags.')}</p>
    {raw.media.map(item => <div key={item.url}>
      {/\.(png|jpe?g|gif|webp)$/i.test(item.name) && <details className="media-preview">
        <summary>Preview image</summary>
        {failedPreviews.includes(item.url) ? <p role="status">Preview unavailable. Download the original below.</p>
          : <img src={`${item.url}?preview=1`} alt={item.name} loading="lazy"
            onError={() => setFailedPreviews(urls => [...urls, item.url])} />}
      </details>}
      <a className="media-link" href={item.url}>Download {item.name}</a>
    </div>)}
    {!!raw.issues.length && <p className="review-flag">{raw.issues.join(', ')}</p>}
    {raw.original.is_from_me === false && <p className="small">
      {raw.pairing?.status || 'Legacy pairing — reply links not available'}
      {replyQuestion && <> · Replies to: {replyQuestion}</>}
    </p>}
    {onOpenQuestion && <button className="secondary" onClick={onOpenQuestion}>Review linked question</button>}
    <p className="muted small">{raw.excluded ? 'Excluded from source selection' : group || 'Unassigned'}</p>
  </article>
}

export function Cleanup({ onDirtyChange, view = 'cleanup', questionId = '', onOpenQuestion, onBack, onDetailStateChange, onExportStateChange, onVisualExportDataChange }: {
  onDirtyChange?: (dirty: boolean) => void; view?: WorkspaceView
  questionId?: string; onOpenQuestion?: (id: string) => void; onBack?: () => void
  onDetailStateChange?: (dirty: boolean, saving: boolean) => void
  onExportStateChange?: (needsWarning: boolean) => void
  onVisualExportDataChange?: (data: VisualExportData) => void
}) {
  const auth = useAuth()
  const [workspace, setWorkspace] = useState<CleanupWorkspace | null>(null)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [busy, setBusy] = useState(false)
  const [selected, setSelected] = useState('')
  const [draft, setDraft] = useState<Draft | null>(null)
  const [newQuestionTags, setNewQuestionTags] = useState<TagSelection[]>([])
  const [dirty, setDirty] = useState(false)
  const [editing, setEditing] = useState(false)
  const [rawFilter, setRawFilter] = useState('unassigned')
  const [sender, setSender] = useState('answer')
  const [correctionIds, setCorrectionIds] = useState<string[]>([])
  const [lists, setLists] = useState({
    collection: { search: '', limit: 50, unanswered: false, untagged: false, tags: [] as string[], sort: 'date-oldest' as QuestionSort },
    favorites: { search: '', limit: 50, unanswered: false, untagged: false, tags: [] as string[], sort: 'date-oldest' as QuestionSort },
  })
  const listView = view === 'favorites' ? 'favorites' : 'collection'
  const list = lists[listView]
  const collectionSearch = list.search
  const collectionLimit = list.limit
  const unansweredOnly = list.unanswered
  const updateList = (changes: Partial<typeof list>) => setLists(old => ({ ...old, [listView]: { ...old[listView], ...changes } }))
  const [pngQuestion, setPngQuestion] = useState<CleanupEntry | null>(null)
  const [tagQuestion, setTagQuestion] = useState('')
  const [rawSearch, setRawSearch] = useState('')
  const [checked, setChecked] = useState<string[]>([])
  const [target, setTarget] = useState('')
  const [exportName, setExportName] = useState('')
  const [range, setRange] = useState({ start: '', end: '', timezone: 'America/Toronto' })
  const [uploadProgress, setUploadProgress] = useState<number | null>(null)
  const expire = auth.expire
  const quickSaving = useRef(false)
  const [localQuestion, setLocalQuestion] = useState('')
  const [answerQuestionSearch, setAnswerQuestionSearch] = useState('')
  const [mapState, setMapState] = useState(initialMapState)
  const [statsYear, setStatsYear] = useState<number | null>(null)
  useEffect(() => {
    if (workspace) onVisualExportDataChange?.({ workspace, mapState, year: statsYear })
  }, [workspace, mapState, statsYear, onVisualExportDataChange])
  const [detailDirty, setDetailDirty] = useState(false)
  const [detailSaving, setDetailSaving] = useState(false)
  const [previousRoute, setPreviousRoute] = useState({ view, questionId, localQuestion: '' })
  const reportDetail = useCallback((dirty: boolean, saving: boolean) => {
    setDetailDirty(dirty); setDetailSaving(saving); onDetailStateChange?.(dirty, saving)
  }, [onDetailStateChange])

  const failure = useCallback((reason: unknown) => {
    if (reason instanceof ApiError && reason.status === 401) expire()
    else setError(reason instanceof Error ? reason.message : 'Cleanup request failed.')
  }, [expire])
  const accept = useCallback((next: CleanupWorkspace) => {
    setWorkspace(next)
    setRange({ start: next.start, end: next.end, timezone: next.timezone })
    setCorrectionIds([])
  }, [])
  useEffect(() => {
    onDirtyChange?.(dirty || uploadProgress !== null)
  }, [dirty, uploadProgress, onDirtyChange])
  useEffect(() => {
    let active = true
    void getCleanup().then(value => { if (active) accept(value) }, reason => { if (active) failure(reason) })
    return () => { active = false }
  }, [accept, failure])
  useEffect(() => {
    if (!dirty && uploadProgress === null && !detailDirty && !detailSaving) return
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault() }
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [dirty, uploadProgress, detailDirty, detailSaving])
  if (previousRoute.view !== view || previousRoute.questionId !== questionId
    || previousRoute.localQuestion !== localQuestion) {
    const leavingEntryEditor = previousRoute.view === 'cleanup'
      || (previousRoute.view === 'collection' && (view !== 'collection' || !!questionId || !!localQuestion))
    setPreviousRoute({ view, questionId, localQuestion })
    if (leavingEntryEditor) {
      setDirty(false); setDraft(null); setEditing(false)
    }
  }

  async function quickSave(changes: Record<string, unknown>): Promise<boolean> {
    if (!workspace || !auth.session || quickSaving.current) return false
    quickSaving.current = true; setBusy(true); setError(''); setNotice('')
    try {
      accept(await saveCleanup(workspace.revision, auth.session.csrfToken, changes))
      setNotice('Question updated.')
      return true
    } catch (reason) { failure(reason); return false }
    finally { quickSaving.current = false; setBusy(false) }
  }

  async function reload() {
    if (dirty && !window.confirm('Discard unsaved text changes and reload?')) return
    setBusy(true); setError('')
    try { accept(await getCleanup()); setDraft(null); setSelected(''); setDirty(false); setChecked([]) }
    catch (reason) { failure(reason) }
    finally { setBusy(false) }
  }
  async function save(changes: Record<string, unknown>, message: string, clearDraft = false) {
    if (!workspace || !auth.session) return
    setBusy(true); setError(''); setNotice('')
    try {
      const next = await saveCleanup(workspace.revision, auth.session.csrfToken, changes)
      accept(next); setNotice(next.recoveryCopy
        ? `${message} Recovery copy saved on this PC: cleanup-recovery/${auth.session.user?.id || ''}/${next.recoveryCopy}`
        : message); setChecked([])
      if (clearDraft) {
        const saved = changes.action !== 'merge' && changes.action !== 'reset-originals'
          && changes.action !== 'deduplicate-questions'
          ? next.entries.find(e => e.id === selected) : undefined
        setDraft(saved ? { ...saved } : null)
        if (!saved) setSelected('')
        setDirty(false)
        setEditing(false)
      }
    } catch (reason) { failure(reason) }
    finally { setBusy(false) }
  }
  function toggleEntryExclusion(entry: CleanupEntry, clearDraft = false) {
    const excluded = !entry.excluded
    if (excluded && entry.kind === 'question'
      && !window.confirm('Exclude this question and hide its answers from your collection? You can restore it in Cleanup.')) return
    const message = entry.kind === 'question'
      ? excluded ? 'Question and its answers excluded from the collection.' : 'Question restored to the collection.'
      : excluded ? 'Answer excluded from the collection.' : 'Answer restored to the collection.'
    void save({ action: 'entry-exclude', id: entry.id, excluded }, message, clearDraft)
  }
  async function upload(files: File[]) {
    if (!workspace || !auth.session) return
    if (selected && dirty) {
      setError('Save or cancel text edits before adding files.')
      return
    }
    setBusy(true); setError(''); setNotice(''); setUploadProgress(0)
    try {
      const next = await uploadCleanup(workspace.revision, auth.session.csrfToken, files,
        selected, setUploadProgress, !selected && draft ? draft : undefined)
      accept(next)
      if (!selected && draft) {
        const created = next.entries.find(entry => !workspace.entries.some(old => old.id === entry.id))
        if (!created) throw new ApiError('The upload response did not identify the new entry. Reload before retrying.', 502)
        setSelected(created.id); setDraft({ ...created })
        setDirty(false); setEditing(false)
      }
      setNotice('Files saved privately on this PC.')
    } catch (reason) { failure(reason) }
    finally { setBusy(false); setUploadProgress(null) }
  }
  function choose(entry: CleanupEntry) {
    if (busy || (dirty && !window.confirm('Discard unsaved text changes?'))) return false
    setSelected(entry.id); setDraft({ ...entry }); setDirty(false); setTarget('')
    setEditing(false)
    return true
  }
  function create(day?: string, parent = '', kind: 'question' | 'answer' = parent ? 'answer' : 'question') {
    if (!workspace || (dirty && !window.confirm('Discard unsaved text changes?'))) return
    setSelected(''); setDraft({ ...blank(day || today(workspace.timezone), parent), kind })
    setNewQuestionTags([])
    setDirty(true); setTarget('')
    setEditing(true)
  }
  const activeQuestions = workspace?.entries.filter(e => e.kind === 'question' && !e.excluded) || []
  const gapContext = useMemo(() => {
    const contexts = new Map<string, { before?: CleanupEntry; after?: CleanupEntry }>()
    if (!workspace) return contexts
    const questions = workspace.entries
      .filter(entry => entry.kind === 'question' && !entry.excluded)
      .sort((a, b) => a.day.localeCompare(b.day) || a.sentAt.localeCompare(b.sentAt)
        || a.id.localeCompare(b.id))
    for (const day of workspace.missingDays) {
      let before: CleanupEntry | undefined
      let after: CleanupEntry | undefined
      for (const question of questions) {
        if (question.day < day) before = question
        else if (question.day > day) {
          after = question
          break
        }
      }
      contexts.set(day, { before, after })
    }
    return contexts
  }, [workspace])
  const entryMap = useMemo(() => new Map(workspace?.entries.map(e => [e.id, e])), [workspace])
  const sourceCounts = useMemo(() => {
    const counts = new Map<string, number>()
    for (const raw of workspace?.messages || []) {
      if (raw.entry) counts.set(raw.entry, (counts.get(raw.entry) || 0) + 1)
    }
    return counts
  }, [workspace])
  const answersByQuestion = useMemo(() => {
    const groups = new Map<string, CleanupEntry[]>()
    for (const entry of workspace?.entries || []) {
      if (entry.kind !== 'answer') continue
      const answers = groups.get(entry.parent) || []
      answers.push(entry)
      groups.set(entry.parent, answers)
    }
    for (const answers of groups.values()) {
      answers.sort((a, b) => new Date(a.sentAt).getTime() - new Date(b.sentAt).getTime()
        || a.id.localeCompare(b.id))
    }
    return groups
  }, [workspace])
  const unansweredQuestions = [...activeQuestions]
    .filter(question => !(answersByQuestion.get(question.id) || []).some(answer => !answer.excluded))
    .sort((a, b) => Date.parse(a.sentAt) - Date.parse(b.sentAt)
      || a.day.localeCompare(b.day) || a.id.localeCompare(b.id))
  const latestAnswer = (workspace?.entries || [])
    .filter(entry => entry.kind === 'answer' && !entry.excluded)
    .sort((a, b) => Date.parse(b.sentAt) - Date.parse(a.sentAt) || b.id.localeCompare(a.id))[0]
  const defaultAnswerQuestion = unansweredQuestions.find(question =>
    !latestAnswer || Date.parse(question.sentAt) > Date.parse(latestAnswer.sentAt)) || unansweredQuestions[0]
  const searchableUnansweredQuestions = unansweredQuestions.filter(question =>
    question.id === draft?.parent || `${question.day} ${question.text}`.toLowerCase()
      .includes(answerQuestionSearch.trim().toLowerCase()))
  const current = entryMap.get(selected)
  const linkedRaw = workspace?.messages.filter(m => m.entry === selected) || []
  const related = answersByQuestion.get(selected) || []
  const questions = activeQuestions
  const rawMessages = useMemo(() => (workspace?.messages || []).filter(m => {
    const entry = entryMap.get(m.entry)
    const direction = m.original.invalid_direction ? undefined : m.original.is_from_me
    if (sender === 'question' ? direction !== true : sender === 'answer' ? direction !== false : direction !== undefined) return false
    const needsReview = !!m.issues.length || direction === undefined
      || (entry && entry.kind !== (direction ? 'question' : 'answer'))
      || (direction === false && (!m.pairing?.question
        || (entry?.kind === 'answer' && entry.parent !== m.pairing.question)))
    const matches = rawFilter === 'all' || (rawFilter === 'unassigned' && !m.entry && !m.excluded)
      || (rawFilter === 'issues' && needsReview && !m.excluded)
      || (rawFilter === 'excluded' && m.excluded) || (rawFilter === 'current' && m.entry === selected)
    return matches && `${m.sourceId} ${m.original.text || ''} ${m.original.timestamp || ''}`
      .toLowerCase().includes(rawSearch.toLowerCase()) && (rawFilter === 'excluded' || !m.excluded)
      && (rawFilter !== 'unassigned' || !entry)
  }).sort((a, b) => (a.original.timestamp || '9999').localeCompare(b.original.timestamp || '9999')
    || a.sourceId.localeCompare(b.sourceId, undefined, { numeric: true })), [workspace, rawFilter, selected, rawSearch, entryMap, sender])

  if (!workspace) return <section className="card">
    {error ? <><p role="alert">{error}</p><button onClick={() => void reload()}>Retry</button></>
      : <p role="status">Opening cleanup workspace...</p>}
  </section>

  const toggle = (id: string) => setChecked(ids => ids.includes(id) ? ids.filter(i => i !== id) : [...ids, id])
  const targets = workspace.entries.filter(e => !e.excluded && e.id !== selected
    && (!current || e.kind === current.kind))
  const changeDraft = (value: Partial<Draft>) => { setDraft(old => old && { ...old, ...value }); setDirty(true) }
  const selectAnswerQuestion = (questionId: string) => {
    const question = unansweredQuestions.find(entry => entry.id === questionId)
    if (!question) return
    setDraft(old => old && {
      ...old, parent: question.id, day: question.day, sentAt: `${question.day}T12:00:00+00:00`,
    })
    setDirty(true)
  }
  const checkedMessages = workspace.messages.filter(m => checked.includes(m.id))
  const canGroup = (kind: 'question' | 'answer') => checkedMessages.length > 0
    && checkedMessages.every(m => !m.excluded && !m.original.recovery_required && !m.original.invalid_direction
      && m.original.is_from_me === (kind === 'question'))
  const corrections = workspace.replyCorrections || []
  const combined = workspace.entries.filter(entry => (sourceCounts.get(entry.id) || 0) > 1)
  const pairedCount = workspace.entries.filter(entry => entry.kind === 'answer' && entry.parent).length
  const filesFor = (id: string) => workspace.attachments.filter(item => item.entry === id)
  if (view === 'export') {
    return <BatchPngExport workspace={workspace} onStateChange={onExportStateChange} />
  }
  if (view === 'stats') {
    return <Stats entries={workspace.entries} tags={workspace.tags} timezone={workspace.timezone}
      selectedYear={statsYear} onYearChange={setStatsYear}
      questionHref={id => `#collection/questions/${id}`}
      onOpenQuestion={onOpenQuestion} />
  }
  if (view !== 'cleanup' && (questionId || localQuestion)) {
    return <QuestionDetail key={questionId || localQuestion} id={questionId || localQuestion}
      workspace={workspace} onAccept={accept} onStateChange={reportDetail}
      backLabel={view === 'map' ? 'Back to map' : undefined}
      onBack={() => {
        if (onBack) onBack()
        else if (!detailSaving && (!detailDirty || window.confirm('Discard all unsaved changes and leave this page?'))) setLocalQuestion('')
      }} />
  }
  if (view === 'map') {
    return <QuestionMap entries={workspace.entries} tags={workspace.tags} state={mapState} onChange={setMapState}
      questionHref={id => routeHash({ view: 'map', question: id })}
      onOpenQuestion={onOpenQuestion || setLocalQuestion} />
  }
  if (view !== 'cleanup') {
    const visible = sortQuestions(activeQuestions.filter(q => {
      return (view !== 'favorites' || q.favorite)
        && matchesQuestion(q, answersByQuestion.get(q.id) || [], list)
    }), list.sort)
    return <section className="cleanup">
      <div className="section-title"><h2>{view === 'favorites' ? 'Your favorites' : 'Your collection'}</h2>
        {view === 'collection' && <div className="toolbar">
          <button disabled={busy || dirty}
            onClick={() => create(nextQuestionDay(workspace, activeQuestions))}>Add question</button>
          <button className="secondary" disabled={busy || dirty || !unansweredQuestions.length}
            onClick={() => {
              setAnswerQuestionSearch('')
              if (defaultAnswerQuestion) create(defaultAnswerQuestion.day, defaultAnswerQuestion.id, 'answer')
            }}>Add answer</button>
          {!unansweredQuestions.length && <span className="small muted">No unanswered questions available.</span>}
        </div>}
      </div>
      {view === 'collection' && draft && !selected && editing && <section className="panel">
        <h3>New {draft.kind}</h3>
        <form onSubmit={event => {
          event.preventDefault()
          void save({
            action: 'create', id: selected, ...draft,
            ...(draft.kind === 'question' ? { tags: newQuestionTags } : {}),
          }, draft.kind === 'question' ? 'Question created.' : 'Answer created.', true)
        }}>
          {draft.kind === 'answer' && <>
          <label>Find an unanswered question<input aria-label="Search unanswered questions"
            value={answerQuestionSearch} onChange={event => setAnswerQuestionSearch(event.target.value)}
            placeholder="Search question text or date" /></label>
          <label>Answer belongs to<select required value={draft.parent}
            onChange={event => selectAnswerQuestion(event.target.value)}>
            {searchableUnansweredQuestions.map(question => <option key={question.id} value={question.id}>
              {question.day} · {question.text || 'Attachment-only question'}
            </option>)}
          </select></label>
          {!searchableUnansweredQuestions.length && <p className="small muted">No unanswered questions match this search.</p>}
          </>}
          <label>{draft.kind === 'question' ? 'Question text' : 'Answer text'}<textarea rows={5} required value={draft.text}
            onChange={event => changeDraft({ text: event.target.value })} /></label>
          <label>{draft.kind === 'question' ? 'Question date' : 'Answer date'}<input required type="date" value={draft.day}
            onChange={event => {
              const day = event.target.value
              changeDraft({ day, sentAt: `${day}T12:00:00+00:00` })
            }} /></label>
          <div className="toolbar"><button disabled={busy || (draft.kind === 'answer' && !unansweredQuestions.length)}>
            Save {draft.kind}</button>
            <button className="secondary" type="button" disabled={busy} onClick={() => {
              if (dirty && !window.confirm('Discard unsaved text changes?')) return
              setDraft(null); setSelected(''); setDirty(false); setEditing(false)
            }}>Cancel</button></div>
        </form>
        {draft.kind === 'question' && <QuestionTags tags={workspace.tags} selected={newQuestionTags}
          disabled={busy} onAdd={selection => {
            setNewQuestionTags(old => old.some(tag => JSON.stringify(tag) === JSON.stringify(selection))
              ? old : [...old, selection])
            return true
          }} onRemove={selection => setNewQuestionTags(old =>
            old.filter(tag => JSON.stringify(tag) !== JSON.stringify(selection)))} />}
      </section>}
      <p className="muted">Open a question to view all details and edit. Favorites and tags on cards save immediately.
        {' '}{workspace.entries.filter(entry => entry.kind === 'answer' && !entry.excluded && !entry.parent).length} unmatched answers remain in Cleanup.</p>
      {error && <div role="alert" className="error">{error}
        <button className="secondary" disabled={busy} onClick={() => void reload()}>Reload workspace</button>
      </div>}
      {notice && <p role="status" className="success">{notice}</p>}
      {busy && <p role="status">Saving question changes...</p>}
      <label>Sort questions<select value={list.sort}
        onChange={event => updateList({ sort: event.target.value as QuestionSort, limit: 50 })}>
        <option value="date-oldest">Date: oldest first</option>
        <option value="date-newest">Date: newest first</option>
        <option value="length-shortest">Length: shortest first</option>
        <option value="length-longest">Length: longest first</option>
      </select></label>
      <label>Search collection<input value={collectionSearch}
        onChange={e => updateList({ search: e.target.value, limit: 50 })} /></label>
      <label className="raw-check"><input type="checkbox" checked={unansweredOnly}
        onChange={e => updateList({ unanswered: e.target.checked, limit: 50 })} /> Unanswered only</label>
      <details className="tag-filters"><summary>Filter by tags (match all selected)</summary>
        <label className="raw-check"><input type="checkbox" checked={list.untagged}
          onChange={event => updateList({ untagged: event.target.checked, limit: 50 })} />Untagged only</label>
        {!workspace.tags.length && <p>No tags yet. Create one on a question below.</p>}
        {workspace.tags.map(tag => <label className="raw-check" key={tag.id}>
          <input type="checkbox" checked={list.tags.includes(tag.id)} onChange={event => updateList({
            tags: event.target.checked ? [...list.tags, tag.id] : list.tags.filter(id => id !== tag.id), limit: 50,
          })} />{tag.name}
        </label>)}
      </details>
      <p className="small muted">{visible.length} questions</p>
      {visible.slice(0, collectionLimit).map(q => <article className="panel" key={q.id}>
        <div className="collection-card-heading">
          <p className="eyebrow">Your question · {q.day}</p>
          <div className="collection-card-actions">
          <button className="secondary collection-icon favorite-toggle" aria-pressed={q.favorite} disabled={busy}
            aria-label={`${q.favorite ? 'Remove from' : 'Add to'} favorites: ${q.text || q.day}`}
            title={q.favorite ? 'Remove from favorites' : 'Add to favorites'}
            onClick={() => void quickSave({ action: 'favorite', id: q.id, favorite: !q.favorite })}>
            <svg width="20" height="20" viewBox="0 0 24 24" fill={q.favorite ? 'currentColor' : 'none'}
              stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="m12 3 2.8 5.7 6.2.9-4.5 4.4 1.1 6.2-5.6-3-5.6 3 1.1-6.2L3 9.6l6.2-.9Z" />
            </svg>
          </button>
          <button className="secondary collection-icon" aria-label={`Tags: ${q.text || q.day}`}
            aria-expanded={tagQuestion === q.id} aria-controls={`question-tags-${q.id}`} title="Manage tags"
            onClick={() => setTagQuestion(current => current === q.id ? '' : q.id)}>
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor"
              strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M20 13 13 20a2 2 0 0 1-2.8 0L3 12.8V3h9.8L20 10.2a2 2 0 0 1 0 2.8Z" />
              <circle cx="7.5" cy="7.5" r="1" />
            </svg>
          </button>
          <button className="secondary collection-export" onClick={() => setPngQuestion(q)}
            aria-label={`Export PNG: ${q.text || q.day}`} title="Export PNG">
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor"
              strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M12 3v12m-4-4 4 4 4-4M5 16v5h14v-5" />
            </svg>
          </button>
          </div>
        </div>
        <a className="question-detail-link message-text" href={routeHash({ view, question: q.id })}
          onClick={event => {
            if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return
            event.preventDefault()
            if (busy) return
            if (onOpenQuestion) onOpenQuestion(q.id)
            else setLocalQuestion(q.id)
          }}>{q.text || 'Attachment-only question'}</a>
        {q.tags.length > 0 && <p className="small muted">Tags: {q.tags.map(id => workspace.tags.find(tag => tag.id === id)?.name).join(', ')}</p>}
        <div id={`question-tags-${q.id}`} hidden={tagQuestion !== q.id}>
          <QuestionTags tags={workspace.tags} selected={q.tags.map(id => ({ id }))} disabled={busy}
            onAdd={tag => quickSave({ action: 'tag-add', id: q.id, ...('id' in tag ? { tag: tag.id } : { name: tag.name }) })}
            onRemove={tag => { if ('id' in tag) void quickSave({ action: 'tag-remove', id: q.id, tag: tag.id }) }} />
        </div>
        <AttachmentList items={filesFor(q.id)} />
        {(answersByQuestion.get(q.id) || []).filter(a => !a.excluded).map(a => <div className="collection-answer" key={a.id}>
          <p className="eyebrow">His answer · {new Date(a.sentAt).toLocaleString()}</p>
          <p className="message-text">{a.text || 'Attachment-only answer'}</p>
          <AttachmentList items={filesFor(a.id)} />
        </div>)}
        {!(answersByQuestion.get(q.id) || []).some(a => !a.excluded) && <p className="muted">Unanswered</p>}
      </article>)}
      {visible.length > collectionLimit && <button className="secondary"
        onClick={() => updateList({ limit: collectionLimit + 50 })}>Show more questions</button>}
      {!visible.length && <p>{view === 'favorites'
        ? 'No favorites match this view. Favorite questions in Collection, or clear your filters.'
        : 'No questions match this view. Import or review your messages in Cleanup.'}</p>}
      {pngQuestion && <PngExportDialog key={pngQuestion.id} question={pngQuestion}
        entries={workspace.entries} attachments={workspace.attachments} timezone={workspace.timezone}
        onClose={() => setPngQuestion(null)} />}
    </section>
  }
  return <div className="cleanup">
    <section className="cleanup-intro">
      <div><p className="eyebrow">DATA CLEANUP</p><h2>Make the conversation yours</h2>
        <p className="muted">Match individual messages at your own pace. Originals stay unchanged.
          Nothing is combined or paired unless you choose it.</p></div>
      <button className="secondary" disabled={busy} onClick={() => void reload()}>Reload workspace</button>
    </section>
    {error && <p role="alert" className="error">{error}</p>}
    {notice && <p role="status" className="success">{notice}</p>}
    {uploadProgress !== null && <p role="status">Uploading files: {uploadProgress}%.
      {uploadProgress === 100 ? ' Finishing save on this PC...' : ' Keep this page open.'}</p>}
    <fieldset disabled={busy}>
      <MatchingBoard workspace={workspace} disabled={busy || dirty} onChoose={choose}
        onExclude={entry => toggleEntryExclusion(entry)}
        onPair={(id, parent) => void save({ action: 'pair', id, parent },
          parent ? 'Answer matched. Text and files were preserved.' : 'Answer unpaired. Find it in Unmatched answers.', true)} />
      <div className="toolbar">
        <button onClick={() => create()}>+ Add question</button>
        <button className="secondary" onClick={() => create(undefined, '', 'answer')}>+ Add answer</button>
        <button className="secondary" disabled={dirty || !pairedCount} onClick={() => {
          if (window.confirm(`Unpair all ${pairedCount} answers? Text, groups, and attachments will be preserved.`)) {
            void save({ action: 'unpair-all' }, 'All answers are now unmatched. Text and attachments were preserved.', true)
          }
        }}>Unpair all answers ({pairedCount})</button>
      </div>
      <details className="panel reset-panel">
        <summary>Start fresh: separate originals and unpair everything</summary>
        <p>This will separate {combined.length} combined groups into individual original messages and
          unpair {pairedCount} answers. <strong>Edited wording in combined groups will be replaced by original text.</strong>
          {' '}Manual entries without originals and individual edited entries stay intact.</p>
        <p>Original files are not deleted. Files without a clear destination go to the unattached file picker.
          A private recovery copy is saved under cleanup-recovery in your data folder before anything changes.</p>
        <p>Eligible unassigned originals also become individual cards on the board.
          Sources requiring recovery or special-event review remain in Original message tools.</p>
        <div className="reset-preview">{combined.map(entry => <article key={entry.id}>
          <p><strong>Replace combined text:</strong> {entry.text || 'Attachment-only group'}</p>
          <ul>{workspace.messages.filter(raw => raw.entry === entry.id).map(raw =>
            <li key={raw.id}>{raw.original.text || 'Attachment-only / undecoded original'}</li>)}</ul>
        </article>)}</div>
        <button disabled={dirty} onClick={() => {
          if (window.confirm('Replace combined edited text with individual originals and unpair ALL answers? A recovery copy will be saved first.')) {
            void save({ action: 'reset-originals', confirmed: true },
              'Combined groups separated into originals. All answers are unmatched.', true)
          }
        }}>Save recovery copy and start fresh</button>
      </details>
      <details className="panel">
        <summary>Reply pairing suggestions</summary>
      <section className="panel">
        <h2>Reply pairing review</h2>
        <p className="muted">Explicit iMessage reply links take priority over message order. Re-export and import
          with the updated exporter to add reply links to older imports. Existing text and pairings stay unchanged until you approve corrections.</p>
        {!!corrections.length && <div className="toolbar">
          <strong>{corrections.length} corrections available · {correctionIds.length} selected</strong>
          <button className="secondary" onClick={() => setCorrectionIds(corrections.map(item => item.id))}>Select all corrections</button>
          <button className="secondary" onClick={() => setCorrectionIds([])}>Clear corrections selection</button>
        </div>}
        <div className="reply-corrections">{corrections.map(item => <label className="reply-correction" key={item.id}>
          <span className="raw-check"><input type="checkbox" checked={correctionIds.includes(item.id)}
            onChange={() => setCorrectionIds(ids => ids.includes(item.id) ? ids.filter(id => id !== item.id) : [...ids, item.id])} />
            <strong>{item.text || 'Attachment-only answer'}</strong></span>
          <span>Currently under: {entryMap.get(item.fromQuestion)?.text || '(no text)'}</span>
          <span>Replies to: {entryMap.get(item.question)?.text || '(no text)'}</span>
        </label>)}</div>
        {!corrections.length && <p>No safe automatic corrections available. Check unpaired answers and review flags below.</p>}
        <button disabled={!correctionIds.length || dirty} onClick={() => void save(
          { action: 'apply-replies', ids: correctionIds }, 'Selected reply pairings corrected. Cleaned text was preserved.', true,
        )}>Apply selected reply corrections</button>
        <p className="small muted">Combined answers are only suggested when all their sources agree.
          Answers without a usable link require manual pairing; they are never assigned by timestamp.</p>
      </section></details>
      <details className="panel" open={!workspace.messages.length}>
        <summary>Import a local export</summary>
        <p className="muted small">Imports stay on this PC. Re-imports do not overwrite corrections, regrouping,
          or exclusions. Export identity uses the chat row ID: only import backups of this same conversation.</p>
        <div className="toolbar">
          <label>Export folder<select value={exportName} onChange={e => setExportName(e.target.value)}>
            <option value="">Choose export...</option>
            {workspace.exports.map(name => <option key={name}>{name}</option>)}
          </select></label>
          <button disabled={!exportName || dirty} onClick={() => void save(
            { action: 'import', export: exportName }, 'Export imported. Original messages and proposed groups are ready.',
          )}>Import into workspace</button>
        </div>
        {!workspace.exports.length && <p>No local exports found. Run the exporter on this PC first.</p>}
      </details>
      <details className="panel">
        <summary>Daily coverage &amp; settings</summary>
        <div className="section-title"><h2>Daily coverage</h2>
          <span>{activeQuestions.length} questions · {workspace.missingDays.length} missing days
            · {Object.keys(workspace.multipleDays).length} days with multiple questions</span></div>
        <p className="muted small">Uses each question's editable question date, not the answer date.
          Changing timezone affects future imports; it does not shift dates you have already reviewed.</p>
        <div className="toolbar">
          <label>Start<input type="date" value={range.start} onChange={e => setRange({ ...range, start: e.target.value })} /></label>
          <label>End<input type="date" value={range.end} onChange={e => setRange({ ...range, end: e.target.value })} /></label>
          <label>Timezone<input value={range.timezone} onChange={e => setRange({ ...range, timezone: e.target.value })} /></label>
          <button disabled={!range.start || !range.end || dirty} onClick={() => void save(
            { action: 'settings', ...range }, 'Coverage range saved.',
          )}>Apply range</button>
        </div>
        <details><summary>Missing days ({workspace.missingDays.length})</summary>
          <div className="gap-list">{workspace.missingDays.map(day => {
            const context = gapContext.get(day)
            return <article className="missing-day" key={day}>
              <p className="eyebrow">{day} · Missing question</p>
              <div className="missing-context">
                {(['before', 'after'] as const).map(position => {
                  const question = context?.[position]
                  return <div key={position}>
                    <span className="muted small">{position === 'before' ? 'Previous question' : 'Next question'}</span>
                    {question ? <button className="gap-question"
                    aria-label={`Review ${position === 'before' ? 'previous' : 'next'} question from ${question.day} near missing day ${day}`}
                      onClick={() => choose(question)}>
                      <strong>{question.day}</strong>
                      <span>{question.text || 'Attachment-only question'}</span>
                    </button> : <p className="muted small">No {position === 'before' ? 'earlier' : 'later'} question</p>}
                  </div>
                })}
              </div>
              <button onClick={() => create(day)}>Add question for {day}</button>
            </article>
          })}</div>
          {!workspace.missingDays.length && <p>No missing days in the selected range.</p>}
        </details>
      </details>
      <details className="panel">
        <summary>Duplicate question tools</summary>
          <p className="muted small">Finds active questions with non-empty exact text matches across dates, ignoring case and whitespace. The earliest question is kept; its answers and source links are preserved.</p>
          <button className="secondary" disabled={!workspace.duplicateQuestionCount || dirty}
            onClick={() => {
              const count = workspace.duplicateQuestionCount
              if (window.confirm(
                `Permanently remove ${count} duplicate question${count === 1 ? '' : 's'}? ` +
                'The earliest question will be kept, and answers and original message records will be moved to it. This cannot be undone.',
              )) {
                void save(
                  { action: 'deduplicate-questions' },
                  `${count} duplicate question${count === 1 ? '' : 's'} permanently removed. Answers and original message records were preserved.`,
                  true,
                )
              }
            }}>Remove duplicates ({workspace.duplicateQuestionCount})</button>
      </details>
      <div id="entry-details" className="entry-details">
        <section className="panel entry-panel">
          {draft && <button className="secondary" onClick={() => {
            if (dirty && !window.confirm('Discard unsaved text changes?')) return
            setSelected(''); setDraft(null); setDirty(false); setChecked([])
          }}>Back to questions</button>}
          {!draft ? <><h2>Review a question</h2><p>Select a question or add one for a missing day.</p>
            <p className="muted">Use original message review below to find missed messages. Check messages and assign them
              to the entry you are reviewing. Use Merge to combine entire question or answer groups.</p></> : <>
            <h2>{selected ? editing ? 'Edit' : 'Review' : 'New'} {draft.kind}{current?.excluded ? ' (excluded)' : ''}</h2>
            {current?.kind === 'answer' && <div className="question-context">
              <p className="eyebrow">Your question</p>
              <p className="message-text">{current.parent
                ? entryMap.get(current.parent)?.text || 'Attachment-only question' : 'Unmatched — choose a question on the board.'}</p>
            </div>}
            {!editing ? <>
              <p className="eyebrow">{draft.kind === 'question' ? 'Your question' : 'His answer'} · {draft.day}</p>
              <p className="message-text">{draft.text || 'Attachment / undecoded message'}</p>
              <button onClick={() => setEditing(true)}>Edit {draft.kind}</button>
            </> : <form onSubmit={e => {
              e.preventDefault()
              void save({ action: selected ? 'edit' : 'create', id: selected, ...draft }, 'Entry saved.', true)
            }}>
              <label>Cleaned text<textarea rows={7} value={draft.text} onChange={e => changeDraft({ text: e.target.value })} /></label>
              {!selected && <label>Entry type<select value={draft.kind} onChange={event => changeDraft({
                kind: event.target.value === 'answer' ? 'answer' : 'question', parent: '',
              })}><option value="question">Question</option><option value="answer">Answer</option></select></label>}
              <label>Question / entry date<input required type="date" value={draft.day} onChange={e => changeDraft({ day: e.target.value })} /></label>
              <label>Sent timestamp (include UTC offset)<input required value={draft.sentAt}
                onChange={e => changeDraft({ sentAt: e.target.value })} /></label>
              {draft.kind === 'answer' && <label>Answer belongs to<select value={draft.parent}
                onChange={e => changeDraft({ parent: e.target.value })}>
                <option value="">Unmatched</option>
                {activeQuestions.map(q => <option key={q.id} value={q.id}>{q.day} · {q.text.slice(0, 100)}</option>)}
              </select></label>}
              <div className="toolbar"><button>Save {draft.kind}</button>
                <button className="secondary" type="button" onClick={() => {
                  if (!dirty || window.confirm('Discard unsaved text changes?')) {
                    setDraft(null); setSelected(''); setDirty(false)
                  }
                }}>Cancel</button></div>
              {dirty && <p className="muted small">Unsaved changes. Save or cancel before changing source assignments.</p>}
            </form>}
            {!current && <section className="entry-attachments">
              <h3>Add files</h3>
              <p className="small">For an attachment-only entry, choose files below to save the entry and its files together.</p>
              <label>Upload files and save new entry<input type="file" multiple onChange={event => {
                const files = Array.from(event.target.files || [])
                if (files.length) void upload(files)
                event.target.value = ''
              }} /></label>
            </section>}
            {current && <AttachmentEditor key={current.id} entry={current} entries={workspace.entries}
              items={workspace.attachments} disabled={busy || dirty || current.excluded}
              onAssign={(id, target) => void save({ action: 'attachment-assign', id, target },
                target ? 'File attached. Original messages were not moved.' : 'File detached. It remains in Unattached files.', true)}
              onUpload={files => void upload(files)} />}
            {current && <div className="entry-actions">
              <button className="secondary" disabled={dirty} onClick={() => toggleEntryExclusion(current, true)}>
                {current.excluded ? 'Restore entry' : 'Exclude entry'}</button>
              {current.kind === 'answer' && <button className="secondary" disabled={dirty}
                onClick={() => { const parent = entryMap.get(current.parent); if (parent) choose(parent) }}>Back to question</button>}
              {current.kind === 'question' && <>
                <h3>Answers ({related.filter(a => !a.excluded).length})</h3>
                <p className="muted small">Excluding a question hides its answers too; restoring the question preserves them.</p>
                {related.map(answer => <button key={answer.id} className="answer-item secondary" onClick={() => choose(answer)}>
                  {answer.excluded ? '[Excluded] ' : ''}{answer.text || 'Attachment / undecoded answer'}
                </button>)}
                <button disabled={dirty || current.excluded} onClick={() => create(current.day, current.id)}>+ Add answer</button>
                <button className="secondary" disabled={dirty || questions.findIndex(q => q.id === current.id) < 0
                  || questions.findIndex(q => q.id === current.id) === questions.length - 1}
                  onClick={() => {
                    const next = questions[questions.findIndex(q => q.id === current.id) + 1]
                    if (next) choose(next)
                  }}>Next question</button>
              </>}
              <details><summary>Original messages ({linkedRaw.length})</summary>
              <p className="muted small">Assignments do not overwrite cleaned text. Use the button below if you want to rebuild it.
                Excluding a source does not remove words already copied into cleaned text.</p>
              {linkedRaw.map(raw => <RawCard key={raw.id} raw={raw} checked={checked.includes(raw.id)}
                onCheck={() => toggle(raw.id)} replyQuestion={entryMap.get(raw.pairing?.question || '')?.text} />)}
              {!!linkedRaw.length && <button className="secondary" onClick={() => {
                if (!dirty || window.confirm('Replace unsaved text with original message text?')) {
                  setEditing(true)
                  changeDraft({ text: linkedRaw.filter(m => !m.excluded).sort((a, b) =>
                    (a.original.timestamp || '').localeCompare(b.original.timestamp || '')
                    || a.sourceId.localeCompare(b.sourceId, undefined, { numeric: true }))
                    .map(m => m.original.text || '').filter(Boolean).join('\n\n') })
                }
              }}>Copy active originals into text</button>}</details>
              <h3>Combine {current.kind} groups</h3>
              <label>Merge this entry into<select value={target} onChange={e => setTarget(e.target.value)}>
                <option value="">Choose destination...</option>
                {targets.map(e => <option key={e.id} value={e.id}>{e.day} · {e.text.slice(0, 100)}</option>)}
              </select></label>
              <button disabled={!target || dirty || current.excluded} onClick={() => {
                if (window.confirm('Append this cleaned text to the destination and move all source messages and answers? This entry will be excluded.')) {
                  void save({ action: 'merge', id: selected, target }, 'Groups merged. The old entry remains in exclusions.', true)
                }
              }}>Merge into destination</button>
            </div>}
          </>}
        </section>
      </div>
      <details className="panel">
        <summary>Original message tools</summary>
      <section>
        <div className="section-title"><h2>Original message review</h2>
          <span>{workspace.messages.length} source records · {workspace.messages.filter(m => !m.entry && !m.excluded).length} unassigned</span></div>
        <div className="toolbar">
          <label>Message type<select value={sender} onChange={e => { setSender(e.target.value); setChecked([]) }}>
            <option value="question">Your questions</option>
            <option value="answer">His answers</option>
            <option value="unknown">Unknown sender — needs review</option>
          </select></label>
          <label>Search original messages<input value={rawSearch} onChange={e => setRawSearch(e.target.value)}
            placeholder="Text, message ID, or timestamp" /></label>
          <label>Show sources<select value={rawFilter} onChange={e => { setRawFilter(e.target.value); setChecked([]) }}>
            <option value="all">All active sources</option><option value="unassigned">Unassigned</option>
            <option value="issues">Needs review</option><option value="current">Current entry</option>
            <option value="excluded">Excluded sources</option>
          </select></label>
        </div>
        <div className="source-toolbar">
          <strong>{checked.length} selected</strong>
          <button className="secondary" onClick={() => setChecked([])}>Clear selection</button>
          <button disabled={!canGroup('question') || dirty} onClick={() => void save(
            { action: 'group', ids: checked, kind: 'question' },
            'New question created from the selected messages. Previous cleaned entries were not changed.',
          )}>New question from selected</button>
          <button disabled={!canGroup('answer') || !current || dirty || current.excluded} onClick={() => void save(
            { action: 'group', ids: checked, kind: 'answer', parent: current?.kind === 'question' ? current.id : current?.parent },
            'New answer created from the selected messages. Previous cleaned entries were not changed.',
          )}>New answer from selected</button>
          <button disabled={!current || !canGroup(current.kind) || current.excluded || dirty} onClick={() => void save(
            { action: 'assign', ids: checked, target: selected }, 'Sources assigned. Cleaned text was not changed.',
          )}>Assign to current {current?.kind || 'entry'}</button>
          <button className="secondary" disabled={!checked.length || dirty} onClick={() => void save(
            { action: 'assign', ids: checked, target: '' }, 'Sources detached. Existing cleaned text was not changed.',
          )}>Detach</button>
          <button className="secondary" disabled={!checked.length || dirty} onClick={() => void save(
            { action: 'raw-exclude', ids: checked, excluded: rawFilter !== 'excluded' },
            rawFilter === 'excluded' ? 'Sources restored.' : 'Sources excluded. Existing cleaned text was not changed.',
          )}>{rawFilter === 'excluded' ? 'Restore sources' : 'Exclude sources'}</button>
        </div>
        <p className="muted small">Select individual messages to regroup them or create a question/answer from them.
          Regrouping does not remove copied text from previous entries: review and exclude those separately.
          Exclusions are reversible, not permanent deletion.</p>
        <div className="raw-list">{rawMessages.map(raw => <RawCard key={raw.id} raw={raw}
          checked={checked.includes(raw.id)} onCheck={() => toggle(raw.id)}
          replyQuestion={entryMap.get(raw.pairing?.question || '')?.text}
          onOpenQuestion={raw.pairing?.question ? () => {
            const question = entryMap.get(raw.pairing?.question || '')
            if (question) choose(question)
          } : undefined}
          group={entryMap.get(raw.entry) ? `${entryMap.get(raw.entry)?.kind}: ${entryMap.get(raw.entry)?.text.slice(0, 80) || '(no text)'}` : undefined} />)}</div>
        {!rawMessages.length && <p>No messages match this view.</p>}
      </section></details>
    </fieldset>
  </div>
}
