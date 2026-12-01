import { useEffect, useMemo, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import type { CleanupEntry, CleanupWorkspace } from './lib/api'
import { matchesQuestion, sortQuestions } from './lib/question'
import type { QuestionFilters, QuestionSort } from './lib/question'
import { defaultPngSettings, exchangeEntries, renderExchangePng } from './lib/png'
import { generateBatchPng } from './lib/batchPng'
import type { BatchProgress, BatchResult } from './lib/batchPng'
import { MessageBubbles } from './MessageBubbles'
import { PngOptions } from './PngOptions'
import type { PngSettings } from './lib/png'
import './PngExport.css'
import './BatchPngExport.css'

interface BatchRequest {
  questions: CleanupEntry[]
  workspace: CleanupWorkspace
  settings: PngSettings
  retry: boolean
  format: ExportFormat
}

type ExportFormat = 'zip' | 'pptx'
const formatLabel = (format: ExportFormat) => format === 'pptx' ? 'PowerPoint' : 'ZIP'

interface Download {
  url: string
  filename: string
  count: number
  retry: boolean
  partial: boolean
  downloaded: boolean
  previous: boolean
  format: ExportFormat
}

const emptyProgress: BatchProgress = { completed: 0, succeeded: 0, failures: [] }

export function BatchPngExport({ workspace, onStateChange }: {
  workspace: CleanupWorkspace; onStateChange?: (needsWarning: boolean) => void
}) {
  const [filters, setFilters] = useState<QuestionFilters>({
    search: '', unanswered: false, untagged: false, tags: [],
  })
  const [favorites, setFavorites] = useState(false)
  const [sort, setSort] = useState<QuestionSort>('date-oldest')
  const [limit, setLimit] = useState(50)
  const [selected, setSelected] = useState<string[]>([])
  const [settings, setSettings] = useState(defaultPngSettings)
  const [running, setRunning] = useState(false)
  const [format, setFormat] = useState<ExportFormat>('zip')
  const [total, setTotal] = useState(0)
  const [progress, setProgress] = useState<BatchProgress>(emptyProgress)
  const [result, setResult] = useState<BatchResult | null>(null)
  const [download, setDownload] = useState<Download | null>(null)
  const [error, setError] = useState('')
  const [source, setSource] = useState<{ question: CleanupEntry; request: BatchRequest } | null>(null)
  const sourceNode = useRef<HTMLDivElement>(null)
  const controller = useRef<AbortController | null>(null)
  const retryRequest = useRef<BatchRequest | null>(null)
  const downloadUrl = useRef('')
  const mounted = useRef(false)
  const questions = useMemo(() => workspace.entries.filter(entry =>
    entry.kind === 'question' && !entry.excluded), [workspace.entries])
  const answers = useMemo(() => {
    const map = new Map<string, CleanupEntry[]>()
    for (const entry of workspace.entries) {
      if (entry.kind === 'answer' && !entry.excluded) {
        const group = map.get(entry.parent) || []
        group.push(entry)
        map.set(entry.parent, group)
      }
    }
    return map
  }, [workspace.entries])
  const visible = sortQuestions(questions.filter(question =>
    (!favorites || question.favorite) && matchesQuestion(question, answers.get(question.id) || [], filters)), sort)
  const eligibleIds = new Set(questions.map(question => question.id))
  const selectedIds = new Set(selected.filter(id => eligibleIds.has(id)))
  const visibleIds = new Set(visible.map(question => question.id))
  const hiddenCount = [...selectedIds].filter(id => !visibleIds.has(id)).length
  const needsWarning = running || !!(download && !download.downloaded)

  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
      controller.current?.abort()
      if (downloadUrl.current) URL.revokeObjectURL(downloadUrl.current)
    }
  }, [])
  useEffect(() => {
    onStateChange?.(needsWarning)
    const warn = (event: BeforeUnloadEvent) => event.preventDefault()
    if (needsWarning) window.addEventListener('beforeunload', warn)
    return () => {
      onStateChange?.(false)
      window.removeEventListener('beforeunload', warn)
    }
  }, [needsWarning, onStateChange])

  function updateFilters(change: Partial<QuestionFilters>) {
    setFilters(old => ({ ...old, ...change }))
    setLimit(50)
  }

  async function start(request: BatchRequest) {
    if (controller.current || !request.questions.length) return
    if (download && !download.downloaded && !request.retry
      && !window.confirm(`Replace the undownloaded ${formatLabel(download.format)} with a new batch? Download it first if you want to keep it.`)) return
    const current = new AbortController()
    controller.current = current
    setFormat(request.format)
    setRunning(true); setTotal(request.questions.length); setProgress(emptyProgress); setResult(null); setError('')
    setDownload(old => old && { ...old, previous: true })
    retryRequest.current = null
    try {
      const renderNode = (question: CleanupEntry, signal: AbortSignal) => {
        signal.throwIfAborted()
        flushSync(() => setSource({ question, request }))
        const node = sourceNode.current?.firstElementChild
        if (!(node instanceof HTMLElement)) throw new Error('The export layout is unavailable. Please try again.')
        return node
      }
      const onProgress = (nextProgress: BatchProgress) => {
        if (mounted.current) setProgress(nextProgress)
      }
      const next = request.format === 'pptx'
        ? await (async () => {
          const { generateBatchPptx, renderExchangeSlide } = await import('./lib/batchPptx')
          return generateBatchPptx(request.questions, (question, signal) =>
            renderExchangeSlide(renderNode(question, signal), signal), current.signal, onProgress, request.settings.theme)
        })()
        : await generateBatchPng(request.questions, (question, signal) =>
          renderExchangePng(renderNode(question, signal), signal), current.signal, onProgress)
      if (!mounted.current) return
      setResult(next)
      setProgress(next)
      retryRequest.current = { ...request, questions: next.failures.map(failure => failure.question), retry: true }
      if (next.blob) {
        const url = URL.createObjectURL(next.blob)
        if (downloadUrl.current) URL.revokeObjectURL(downloadUrl.current)
        downloadUrl.current = url
        const partial = next.cancelled || next.failures.length > 0
        setDownload({
          url, count: next.succeeded, retry: request.retry, partial, downloaded: false, previous: false,
          format: request.format,
          filename: `calder-questions${request.retry ? '-retry' : ''}${partial ? '-partial' : ''}.${request.format}`,
        })
      }
    } catch (reason) {
      if (mounted.current) setError(`Could not create the ${formatLabel(request.format)}: ${reason instanceof Error ? reason.message : 'Unknown packaging error.'} Try a smaller batch.`)
    } finally {
      controller.current = null
      if (mounted.current) { setRunning(false); setSource(null) }
    }
  }

  return <section className="cleanup batch-export">
    <h2>Batch Image Export</h2>
    <p>Select questions, choose shared settings, then download a ZIP of PNGs or a PowerPoint with one exchange per slide.
      Everything renders on this device; no records are changed.</p>
    <fieldset disabled={running}>
      <legend>Find and select questions</legend>
      <label>Search questions<input value={filters.search}
        onChange={event => updateFilters({ search: event.target.value })} /></label>
      <label>Sort questions<select value={sort} onChange={event => {
        const value = event.target.value
        if (value === 'date-oldest' || value === 'date-newest' || value === 'length-shortest' || value === 'length-longest') {
          setSort(value); setLimit(50)
        }
      }}>
        <option value="date-oldest">Date: oldest first</option><option value="date-newest">Date: newest first</option>
        <option value="length-shortest">Length: shortest first</option><option value="length-longest">Length: longest first</option>
      </select></label>
      <div className="batch-filter-toggles">
        <label className="raw-check"><input type="checkbox" checked={favorites}
          onChange={event => { setFavorites(event.target.checked); setLimit(50) }} />Favorites only</label>
        <label className="raw-check"><input type="checkbox" checked={filters.unanswered}
          onChange={event => updateFilters({ unanswered: event.target.checked })} />Unanswered only</label>
        <label className="raw-check"><input type="checkbox" checked={filters.untagged}
          onChange={event => updateFilters({ untagged: event.target.checked })} />Untagged only</label>
      </div>
      <details><summary>Filter by tags (match all selected)</summary>
        {!workspace.tags.length && <p>No tags available.</p>}
        {workspace.tags.map(tag => <label className="raw-check" key={tag.id}>
          <input type="checkbox" checked={filters.tags.includes(tag.id)} onChange={event => updateFilters({
            tags: event.target.checked ? [...filters.tags, tag.id] : filters.tags.filter(id => id !== tag.id),
          })} />{tag.name}
        </label>)}
      </details>
      <p role="status">{visible.length} matching questions. {selectedIds.size} selected ({hiddenCount} hidden by filters).</p>
      <p className="small muted">Changing filters keeps checked questions selected. Select all matching includes questions below Show more.</p>
      <div className="toolbar">
        <button className="secondary" disabled={!visible.length}
          onClick={() => setSelected([...new Set([...selectedIds, ...visibleIds])])}>Select all matching</button>
        <button className="secondary" disabled={!visible.some(question => selectedIds.has(question.id))}
          onClick={() => setSelected([...selectedIds].filter(id => !visibleIds.has(id)))}>Deselect matching</button>
        <button className="secondary" disabled={!selectedIds.size} onClick={() => setSelected([])}>Clear selection</button>
      </div>
      <div className="batch-question-list">
        {!visible.length && <p>No questions match these filters.</p>}
        {visible.slice(0, limit).map(question => <label className="batch-question" key={question.id}>
          <input type="checkbox" checked={selectedIds.has(question.id)}
            aria-label={`Select question: ${question.text || question.day}`}
            onChange={event => setSelected(event.target.checked
              ? [...selectedIds, question.id] : [...selectedIds].filter(id => id !== question.id))} />
          <span><span className="small muted">{question.day}{question.favorite ? ' | Favorite' : ''}</span>
            <span className="batch-question-text">{question.text || 'Attachment-only question'}</span>
            {!!question.tags.length && <span className="small muted">Tags: {question.tags.map(id =>
              workspace.tags.find(tag => tag.id === id)?.name).join(', ')}</span>}
          </span>
        </label>)}
      </div>
      {visible.length > limit && <button className="secondary" onClick={() => setLimit(value => value + 50)}>Show more</button>}
    </fieldset>
    <fieldset disabled={running}>
      <legend>Settings for every selected exchange</legend>
      <PngOptions settings={settings} onChange={setSettings} />
      <p className="small muted">1080 pixels wide; maximum 12,000 pixels high per PNG. Times use {workspace.timezone}.
        Unanswered questions have no answers to include. Unmatched and excluded answers are never included.
        Images are stills; other files appear as labeled cards. Missing requested images fail that exchange.</p>
      <div className="toolbar">
        <button disabled={!selectedIds.size} onClick={() => void start({
          questions: sortQuestions(questions.filter(question => selectedIds.has(question.id)), sort),
          workspace, settings: { ...settings }, retry: false, format: 'zip',
        })}>Generate ZIP ({selectedIds.size} questions)</button>
        <button disabled={!selectedIds.size} onClick={() => void start({
          questions: sortQuestions(questions.filter(question => selectedIds.has(question.id)), sort),
          workspace, settings: { ...settings }, retry: false, format: 'pptx',
        })}>Generate PowerPoint ({selectedIds.size} questions)</button>
      </div>
      <p className="small muted">PowerPoint uses 16:9 slides. The question is visible immediately; click once to reveal
        all included answers together in slideshow mode. Images fit without cropping; long exchanges may be small.
        Content is an image, not editable text. Slides without included answers have no animation.</p>
    </fieldset>
    <p className="small muted">Large batches use browser memory even though images render one at a time.
      Use smaller selections if generation fails. On iPhone, save the ZIP to Files and extract it to access the images.</p>
    {running && <div>
      <p role="status">Generating: {progress.completed} of {total} completed.
        {' '}{progress.succeeded} succeeded; {progress.failures.length} failed.</p>
      <progress aria-label="Batch generation progress" value={progress.completed} max={total} />
      {progress.completed === total && <p role="status">Packaging {formatLabel(format)}.
        Cancellation during packaging takes effect when the file is ready.</p>}
      <button className="secondary" onClick={() => controller.current?.abort()}>Cancel generation</button>
    </div>}
    {result && <p role="status">
      {result.cancelled ? 'Cancelled.' : 'Batch finished.'} {result.completed} of {total} completed.
      {' '}{result.succeeded} succeeded; {result.failures.length} failed.
      {!result.succeeded && ` No ${formatLabel(format)} was created for this run.`}
    </p>}
    {error && <p role="alert" className="error">{error}</p>}
    {!!progress.failures.length && <section aria-label="Failed questions">
      <h3>Failed questions</h3>
      <ul>{progress.failures.map(failure => <li key={failure.question.id}>
        {failure.question.day} - {failure.question.text || 'Attachment-only question'}: {failure.message}
      </li>)}</ul>
      {!running && result && <button className="secondary"
        onClick={() => { if (retryRequest.current) void start(retryRequest.current) }}>Retry failed questions</button>}
      <p className="small muted">Retries use the original batch format and settings and produce a separate file with only newly successful exchanges.</p>
    </section>}
    {download && <div>
      <p>{download.previous ? 'Previous run - ' : ''}{download.retry ? 'Retry' : 'Batch'} {formatLabel(download.format)}:
        {' '}{download.count} {download.format === 'pptx' ? 'slides' : 'PNGs'}{download.partial ? ' (partial results)' : ''}.
        {running && ` The new ${formatLabel(format)} is not ready yet.`}</p>
      <a className="png-download" href={download.url} download={download.filename}
        onClick={() => setDownload(old => old && { ...old, downloaded: true })}>Download {formatLabel(download.format)}</a>
    </div>}
    <div className="png-render-source" ref={sourceNode} aria-hidden="true">
      {source && <MessageBubbles
        entries={exchangeEntries(source.question, source.request.workspace.entries, source.request.settings.includeAnswers)}
        attachments={source.request.workspace.attachments} timezone={source.request.workspace.timezone}
        theme={source.request.settings.theme} timestamps={source.request.settings.timestamps}
        includeAttachments={source.request.settings.includeAttachments} />}
    </div>
  </section>
}
