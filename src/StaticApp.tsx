import { useEffect, useMemo, useState } from 'react'
import { AttachmentList } from './CleanupAttachments'
import { loadStaticLibrary } from './lib/staticLibrary'
import type { StaticLibrary } from './lib/staticLibrary'
import type { CleanupEntry } from './lib/api'
import { Stats } from './Stats'
import { QuestionMap } from './QuestionMap'
import { sortQuestions } from './lib/question'
import type { QuestionSort } from './lib/question'
import { initialMapState } from './lib/questionMap'
import './App.css'
import './Cleanup.css'

type View = 'collection' | 'favorites' | 'stats' | 'map'

function route(): { view: View; question: string } {
  const params = new URLSearchParams(window.location.hash.slice(1))
  const view = params.get('view')
  return { view: view === 'favorites' || view === 'stats' || view === 'map' ? view : 'collection' as const,
    question: params.get('question') || '' }
}

function href(view: View, question = '') {
  const params = new URLSearchParams({ view })
  if (question) params.set('question', question)
  return `#${params}`
}

const blankList = () => ({
  search: '', unanswered: false, untagged: false, tags: [] as string[], limit: 50,
  sort: 'date-oldest' as QuestionSort,
})

export function StaticViewer({ library }: { library: StaticLibrary }) {
  const [current, setCurrent] = useState(route)
  const [lists, setLists] = useState({ collection: blankList(), favorites: blankList() })
  const [mapState, setMapState] = useState(initialMapState)
  useEffect(() => {
    const changed = () => setCurrent(route())
    window.addEventListener('hashchange', changed)
    return () => window.removeEventListener('hashchange', changed)
  }, [])
  const listView = current.view === 'favorites' ? 'favorites' : 'collection'
  const list = lists[listView]
  const update = (changes: Partial<typeof list>) => setLists(old => ({
    ...old, [listView]: { ...old[listView], ...changes },
  }))
  const dateFormat = new Intl.DateTimeFormat('en-CA', {
    timeZone: library.timezone, dateStyle: 'medium', timeStyle: 'short',
  })
  const { publicTags, hidden } = useMemo(() => {
    const privateTags = new Set(library.tags.filter(tag => tag.name.trim().toLowerCase() === 'private').map(tag => tag.id))
    return { publicTags: library.tags.filter(tag => !privateTags.has(tag.id)),
      hidden: new Set(library.entries.filter(entry => entry.kind === 'question'
        && entry.tags.some(id => privateTags.has(id))).map(entry => entry.id)) }
  }, [library])
  const questions = library.entries.filter(entry => entry.kind === 'question' && !hidden.has(entry.id))
    .sort((a, b) => a.day.localeCompare(b.day) || a.sentAt.localeCompare(b.sentAt) || a.id.localeCompare(b.id))
  const answers = new Map<string, CleanupEntry[]>()
  for (const entry of library.entries.filter(entry => entry.kind === 'answer')
    .sort((a, b) => Date.parse(a.sentAt) - Date.parse(b.sentAt) || a.id.localeCompare(b.id))) {
    answers.set(entry.parent, [...(answers.get(entry.parent) || []), entry])
  }
  const selected = questions.find(entry => entry.id === current.question)
  const visible = sortQuestions(questions.filter(question =>
    (current.view !== 'favorites' || question.favorite)
    && (!list.unanswered || !answers.get(question.id)?.length)
    && (!list.untagged || !question.tags.length)
    && list.tags.every(tag => question.tags.includes(tag))
    && `${question.day} ${question.text} ${(answers.get(question.id) || []).map(answer => answer.text).join(' ')}`
      .toLowerCase().includes(list.search.toLowerCase())), list.sort)

  function exchange(question: CleanupEntry, detail: boolean) {
    const matched = answers.get(question.id) || []
    return <article className="panel" key={question.id}>
      <div className="collection-card-heading">
        <p className="eyebrow">Your question · {question.day}</p>
        {question.favorite && <span aria-label="Favorite">Favorite</span>}
      </div>
      {detail ? <h2 className="message-text">{question.text || 'Attachment-only question'}</h2>
        : <a className="question-detail-link message-text" href={href(current.view, question.id)}>
          {question.text || 'Attachment-only question'}</a>}
      {detail && <p className="small muted">
        <time dateTime={question.sentAt}>{dateFormat.format(new Date(question.sentAt))}</time> · {library.timezone}
      </p>}
      {question.tags.length > 0 && <p className="small muted">Tags: {question.tags.map(id =>
        library.tags.find(tag => tag.id === id)?.name).join(', ')}</p>}
      <AttachmentList items={library.attachments.filter(file => file.entry === question.id)} download />
      {matched.map(answer => <div className="collection-answer" key={answer.id}>
        <p className="eyebrow">His answer · <time dateTime={answer.sentAt}>
          {dateFormat.format(new Date(answer.sentAt))}</time></p>
        <p className="message-text">{answer.text || 'Attachment-only answer'}</p>
        <AttachmentList items={library.attachments.filter(file => file.entry === answer.id)} download />
      </div>)}
      {!matched.length && <p className="muted">Unanswered</p>}
    </article>
  }

  return <main className="library">
    <header><div><p className="eyebrow">READ-ONLY LIBRARY</p><h1>Calder Questions</h1></div></header>
    <p className="muted">A saved collection. Favorites reflect the collection at export time.</p>
    <nav className="workspace-nav" aria-label="Workspace">
      {(['collection', 'favorites', 'stats', 'map'] as const).map(view => <a key={view} href={href(view)}
        aria-current={current.view === view ? 'page' : undefined}>
        {view === 'collection' ? 'Collection' : view === 'favorites' ? 'Favorites' : view === 'map' ? 'Question Map' : 'Stats'}</a>)}
    </nav>
    <section className="cleanup">
      {current.view === 'stats' ? <Stats entries={library.entries} tags={publicTags} timezone={library.timezone}
        hidden={hidden} questionHref={id => href('collection', id)} /> : current.question ? <>
        <p><a href={href(current.view)}>Back to {current.view}</a></p>
        {selected ? exchange(selected, true) : <p role="alert">This question is not in this published collection.</p>}
      </> : current.view === 'map' ? <QuestionMap entries={library.entries} tags={library.tags}
        state={mapState} onChange={setMapState} questionHref={id => href('map', id)} /> : <>
        <h2>{current.view === 'favorites' ? 'Your favorites' : 'Your collection'}</h2>
        <label>Sort questions<select value={list.sort}
          onChange={event => update({ sort: event.target.value as QuestionSort, limit: 50 })}>
          <option value="date-oldest">Date: oldest first</option>
          <option value="date-newest">Date: newest first</option>
          <option value="length-shortest">Length: shortest first</option>
          <option value="length-longest">Length: longest first</option>
        </select></label>
        <label>Search collection<input value={list.search}
          onChange={event => update({ search: event.target.value, limit: 50 })} /></label>
        <label className="raw-check"><input type="checkbox" checked={list.unanswered}
          onChange={event => update({ unanswered: event.target.checked, limit: 50 })} /> Unanswered only</label>
        <details className="tag-filters">
          <summary>Filter by tags (match all selected)</summary>
          <label className="raw-check"><input type="checkbox" checked={list.untagged}
            onChange={event => update({ untagged: event.target.checked, limit: 50 })} />Untagged only</label>
          {!library.tags.length && <p>No tags are available. All questions are untagged.</p>}
          {publicTags.map(tag => <label className="raw-check" key={tag.id}>
            <input type="checkbox" checked={list.tags.includes(tag.id)} onChange={event => update({
              tags: event.target.checked ? [...list.tags, tag.id] : list.tags.filter(id => id !== tag.id), limit: 50,
            })} />{tag.name}
          </label>)}
        </details>
        <p className="small muted">{visible.length} questions</p>
        {visible.slice(0, list.limit).map(question => exchange(question, false))}
        {!visible.length && <p>No questions match this view.</p>}
        {visible.length > list.limit && <button className="secondary"
          onClick={() => update({ limit: list.limit + 50 })}>Show more questions</button>}
      </>}
    </section>
    <p className="muted small">Snapshot: {dateFormat.format(new Date(library.exportedAt))} · {library.timezone}</p>
  </main>
}

export function StaticApp() {
  const [library, setLibrary] = useState<StaticLibrary | null>(null)
  const [error, setError] = useState('')
  const [attempt, setAttempt] = useState(0)
  useEffect(() => {
    let active = true
    void loadStaticLibrary().then(value => {
      if (active) setLibrary(value)
    }, reason => {
      if (active) setError(reason instanceof Error ? reason.message : 'Could not load the static collection.')
    })
    return () => { active = false }
  }, [attempt])
  if (library) return <StaticViewer library={library} />
  return <main className="library"><h1>Calder Questions</h1>
    {error ? <><p role="alert" className="error">{error}</p>
      <button onClick={() => { setError(''); setAttempt(value => value + 1) }}>Retry</button></>
      : <p role="status">Loading collection...</p>}
  </main>
}
