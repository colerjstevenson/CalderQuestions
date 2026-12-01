import { memo, useEffect, useRef, useState } from 'react'
import type { CleanupWorkspace } from './lib/api'
import { getCleanup } from './lib/api'
import type { MapState } from './lib/questionMap'
import { initialMapState } from './lib/questionMap'
import type { PngTheme } from './MessageBubbles'
import { Stats } from './Stats'
import { QuestionMap } from './QuestionMap'
import { renderVisualPng, snapshotVisual } from './lib/visualPng'
import type { CalendarLayout, VisualKind } from './lib/visualPng'
import { createPngZip } from './lib/pngZip'
import './PngExport.css'
import './VisualPngExport.css'

export interface VisualExportData {
  workspace: CleanupWorkspace
  mapState: MapState
  year: number | null
}

interface VisualJob {
  title: string
  filename: string
  snapshot: HTMLElement
}

const mapViews = ['network', 'cooccurrence', 'timeline', 'groups'] as const
const visualKinds: VisualKind[] = ['chart', 'cards', 'table', 'calendar', 'network', 'matrix', 'groups']
const noChange = () => {}
const questionHref = (id: string) => `#collection/questions/${id}`

function collectVisuals(source: HTMLElement | null, calendarLayout: CalendarLayout): VisualJob[] {
  if (!source) throw new Error('The visual layouts are unavailable. Close export and try again.')
  const jobs = [...source.querySelectorAll<HTMLElement>('[data-visual-title]')].map(marker => {
    const region = marker.closest<HTMLElement>('[data-visual-region]')
    const { visualTitle: title, visualFilename: filename, visualContext: context, visualKind } = marker.dataset
    const kind = visualKinds.find(value => value === visualKind)
    if (!region || !title || !filename || !context || !kind) throw new Error('A visual layout could not be prepared.')
    return { title, filename, snapshot: snapshotVisual(region, title, context, kind, calendarLayout) }
  })
  if (jobs.length !== 11 || new Set(jobs.map(job => job.filename)).size !== 11) {
    throw new Error('Could not prepare all 11 visual layouts. Close export and reload before trying again.')
  }
  return jobs
}

export function AllVisualPngExport({ data }: { data: VisualExportData | null }) {
  const [request, setRequest] = useState<VisualExportData | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const mounted = useRef(false)
  useEffect(() => { mounted.current = true; return () => { mounted.current = false } }, [])
  async function open() {
    setLoading(true); setError('')
    const mapState = data?.mapState || initialMapState()
    const year = data?.year ?? null
    try {
      const workspace = await getCleanup()
      if (mounted.current) setRequest({ workspace, mapState, year })
    } catch (reason) {
      if (mounted.current) setError(reason instanceof Error ? reason.message : 'Could not load saved visuals. Please try again.')
    } finally { if (mounted.current) setLoading(false) }
  }
  return <>
    <button className="secondary" disabled={loading} onClick={() => void open()}>{loading ? 'Loading visuals...' : 'Export all PNGs'}</button>
    {error && <p role="alert" className="error">{error}</p>}
    {request && <AllVisualDialog data={request} onClose={() => setRequest(null)} />}
  </>
}

function AllVisualDialog({ data, onClose }: { data: VisualExportData; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null)
  const sources = useRef<HTMLDivElement>(null)
  const controller = useRef<AbortController | null>(null)
  const mounted = useRef(false)
  const url = useRef('')
  const [theme, setTheme] = useState<PngTheme>('light')
  const [calendarLayout, setCalendarLayout] = useState<CalendarLayout>('standard')
  const [running, setRunning] = useState(false)
  const [completed, setCompleted] = useState(0)
  const [succeeded, setSucceeded] = useState(0)
  const [failures, setFailures] = useState<{ title: string; message: string }[]>([])
  const [error, setError] = useState('')
  const [result, setResult] = useState<{ url: string; partial: boolean; downloaded: boolean; theme: PngTheme } | null>(null)
  const [finished, setFinished] = useState(false)
  const [cancelled, setCancelled] = useState(false)
  const needsWarning = running || !!(result && !result.downloaded)
  useEffect(() => {
    mounted.current = true
    const element = dialog.current
    const focus = document.activeElement
    element?.showModal()
    return () => {
      mounted.current = false
      controller.current?.abort()
      if (url.current) URL.revokeObjectURL(url.current)
      element?.close()
      if (focus instanceof HTMLElement && focus.isConnected) focus.focus()
    }
  }, [])
  useEffect(() => {
    if (!needsWarning) return
    const warn = (event: BeforeUnloadEvent) => event.preventDefault()
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [needsWarning])

  function close() {
    if (needsWarning && !window.confirm('Close export? Active rendering will stop and any undownloaded ZIP will be lost.')) return
    onClose()
  }

  async function generate() {
    if (controller.current) return
    if (result && !result.downloaded && !window.confirm('Replace the undownloaded ZIP? Download it first if you want to keep it.')) return
    if (url.current) { URL.revokeObjectURL(url.current); url.current = '' }
    setResult(null); setFailures([]); setError(''); setCompleted(0); setSucceeded(0); setFinished(false); setCancelled(false)
    const current = new AbortController()
    controller.current = current
    setRunning(true)
    const zip = createPngZip()
    let successCount = 0
    let completedCount = 0
    const failed: { title: string; message: string }[] = []
    try {
      const jobs = collectVisuals(sources.current, calendarLayout)
      for (const job of jobs) {
        if (current.signal.aborted) break
        let bytes: Uint8Array
        try {
          const blob = await renderVisualPng(job.snapshot, theme, current.signal)
          if (current.signal.aborted) break
          bytes = new Uint8Array(await blob.arrayBuffer())
          if (current.signal.aborted) break
        } catch (reason) {
          if (current.signal.aborted) break
          failed.push({ title: job.title, message: reason instanceof Error ? reason.message : 'PNG rendering failed. Please try again.' })
          completedCount++
          if (mounted.current) { setFailures([...failed]); setCompleted(completedCount) }
          continue
        }
        zip.add(job.filename, bytes)
        successCount++; completedCount++
        if (mounted.current) { setSucceeded(successCount); setCompleted(completedCount) }
      }
      if (!mounted.current) return
      if (successCount) {
        const blob = zip.finish()
        url.current = URL.createObjectURL(blob)
        setResult({ url: url.current, partial: failed.length > 0 || current.signal.aborted, downloaded: false, theme })
      }
      setFinished(true)
      setCancelled(current.signal.aborted)
    } catch (reason) {
      if (mounted.current) setError(`Could not create the ZIP: ${reason instanceof Error ? reason.message : 'Unknown archive error.'}`)
    } finally {
      zip.dispose()
      controller.current = null
      if (mounted.current) setRunning(false)
    }
  }

  return <dialog ref={dialog} className="png-dialog" aria-label="Export all visuals as PNGs"
    onCancel={event => { event.preventDefault(); close() }}>
    <div className="png-heading"><h2>Export all visuals as PNGs</h2>
      <button className="secondary" onClick={close} autoFocus>Close</button></div>
    <p>One ZIP containing 11 separate PNGs: summary cards, three histograms, tag counts,
      the year calendar, monthly totals, and all four Question Map views.</p>
    <p className="small muted">Uses the selected Stats year (or latest year if none was selected) and current map search/tag filters,
      captured when you opened export. Collection/Favorites filters do not affect Stats. Rendering stays on this device.</p>
    <div className="png-options"><label>Background<select disabled={running} value={theme} onChange={event => {
      const value = event.target.value
      if (value === 'light' || value === 'dark' || value === 'transparent') setTheme(value)
    }}><option value="light">Light</option><option value="dark">Dark</option><option value="transparent">Transparent</option></select></label>
      <label>Calendar layout<select disabled={running} value={calendarLayout} onChange={event => {
        const value = event.target.value
        if (value === 'standard' || value === 'widescreen') setCalendarLayout(value)
      }}><option value="standard">Standard (3 columns by 4 rows)</option>
        <option value="widescreen">PowerPoint widescreen (16:9)</option></select></label></div>
    <p className="small muted">Calendar: {calendarLayout === 'widescreen'
      ? 'four columns by three rows, 1920 by 1080 pixels for a widescreen PowerPoint slide.'
      : 'three columns by four rows.'} Network: fitted to all filtered questions.
      Empty visuals are exported with a no-data message. Oversized visuals are reported as failures, never clipped.
      Transparent uses dark text for light backgrounds.</p>
    <button disabled={running} onClick={() => void generate()}>{finished || error ? 'Generate ZIP again' : 'Generate ZIP'}</button>
    {running && <button className="secondary" onClick={() => controller.current?.abort()}>Cancel generation</button>}
    {(running || finished) && <p role="status">{running ? 'Generating' : cancelled ? 'Cancelled' : 'Finished'}:
      {' '}{completed} of 11 completed; {succeeded} succeeded; {failures.length} failed.
      {finished && !succeeded && ' No ZIP was created.'}</p>}
    {running && <progress aria-label="Visual export progress" value={completed} max={11} />}
    {error && <p role="alert" className="error">{error}</p>}
    {!!failures.length && <div role="alert"><h3>Failed visuals</h3>
      <ul>{failures.map(failure => <li key={failure.title}>{failure.title}: {failure.message}</li>)}</ul>
      <p>Download successful images, then close export, adjust filters if needed, and try again.</p></div>}
    {result && <div>
      <p>{succeeded} PNGs in this ZIP{result.partial ? ' (partial results)' : ''}. Background: {result.theme}.</p>
      <a className="png-download" href={result.url} download={`calder-all-visuals${result.partial ? '-partial' : ''}.zip`}
        onClick={() => setResult(old => old && { ...old, downloaded: true })}>Download ZIP</a>
    </div>}
    <div hidden ref={sources} aria-hidden="true"><VisualSources data={data} /></div>
  </dialog>
}

const VisualSources = memo(function VisualSources({ data }: { data: VisualExportData }) {
  return <>
    <Stats entries={data.workspace.entries} tags={data.workspace.tags} timezone={data.workspace.timezone}
      selectedYear={data.year} questionHref={questionHref} exportSource />
    {mapViews.map(view => <QuestionMap key={view} entries={data.workspace.entries} tags={data.workspace.tags}
      state={{ ...data.mapState, view }} onChange={noChange} questionHref={questionHref} exportSource />)}
  </>
})
