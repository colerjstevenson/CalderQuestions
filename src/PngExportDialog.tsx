import { useEffect, useMemo, useRef, useState } from 'react'
import type { CleanupAttachment, CleanupEntry } from './lib/api'
import { MessageBubbles } from './MessageBubbles'
import type { PngTheme } from './MessageBubbles'
import { exchangeEntries, pngFilename, renderExchangePng } from './lib/png'
import './PngExport.css'

export function PngExportDialog({ question, entries, attachments, timezone, onClose }: {
  question: CleanupEntry; entries: CleanupEntry[]; attachments: CleanupAttachment[]
  timezone: string; onClose: () => void
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const source = useRef<HTMLDivElement>(null)
  const hasAnswers = entries.some(entry => entry.kind === 'answer' && entry.parent === question.id && !entry.excluded)
  const [includeAnswers, setIncludeAnswers] = useState(hasAnswers)
  const [timestamps, setTimestamps] = useState(true)
  const [includeAttachments, setIncludeAttachments] = useState(true)
  const [theme, setTheme] = useState<PngTheme>('light')
  const [attempt, setAttempt] = useState(0)
  const [preview, setPreview] = useState('')
  const [error, setError] = useState('')
  const [dimensions, setDimensions] = useState('')
  const messages = useMemo(() => exchangeEntries(question, entries, includeAnswers),
    [question, entries, includeAnswers])
  const filename = pngFilename(question.day, question.id)

  useEffect(() => {
    const element = dialog.current
    const previousFocus = document.activeElement
    element?.showModal()
    return () => {
      element?.close()
      if (previousFocus instanceof HTMLElement) previousFocus.focus()
    }
  }, [])

  useEffect(() => {
    const controller = new AbortController()
    let url = ''
    const timer = setTimeout(() => {
      setPreview(''); setError(''); setDimensions('')
      const node = source.current?.firstElementChild
      if (!(node instanceof HTMLElement)) {
        setError('The export layout is unavailable. Close the dialog and try again.')
        return
      }
      void renderExchangePng(node, controller.signal).then(blob => {
        if (controller.signal.aborted) return
        url = URL.createObjectURL(blob)
        setPreview(url)
      }, reason => {
        if (!controller.signal.aborted) setError(reason instanceof Error ? reason.message : 'PNG export failed. Please try again.')
      })
    }, 150)
    return () => {
      clearTimeout(timer)
      controller.abort()
      if (url) URL.revokeObjectURL(url)
    }
  }, [messages, attachments, timezone, theme, timestamps, includeAttachments, attempt])

  function changeOptions(change: () => void) {
    setPreview(''); setError(''); setDimensions('')
    change()
  }

  return <dialog ref={dialog} className="png-dialog" aria-labelledby="png-title" onCancel={onClose}>
    <div className="png-heading">
      <h2 id="png-title">Export exchange as PNG</h2>
      <button className="secondary" onClick={onClose} autoFocus>Close</button>
    </div>
    <p className="small muted">1080 pixels wide. Rendered only on this device. The preview is the exact PNG you download.</p>
    <div className="png-options">
      <label>Theme<select value={theme} onChange={event => {
        const value = event.target.value
        if (value === 'light' || value === 'dark' || value === 'transparent') changeOptions(() => setTheme(value))
      }}>
        <option value="light">Light</option><option value="dark">Dark</option><option value="transparent">Transparent</option>
      </select></label>
      <label><input type="checkbox" checked={includeAnswers} disabled={!hasAnswers}
        onChange={event => changeOptions(() => setIncludeAnswers(event.target.checked))} /> Include answers</label>
      <label><input type="checkbox" checked={timestamps}
        onChange={event => changeOptions(() => setTimestamps(event.target.checked))} /> Show timestamps</label>
      <label><input type="checkbox" checked={includeAttachments}
        onChange={event => changeOptions(() => setIncludeAttachments(event.target.checked))} /> Include attachments</label>
    </div>
    <p className="small muted">Times use {timezone}. Images are stills; other files appear as labeled cards.
      Unmatched and excluded answers are not included. Unavailable images block export rather than being silently omitted.</p>
    {error ? <div role="alert" className="error"><p>{error}</p>
      <button className="secondary" onClick={() => changeOptions(() => setAttempt(value => value + 1))}>Retry PNG</button>
    </div> : !preview && <p role="status">Preparing PNG preview...</p>}
    {preview && <>
      <div className="png-preview" aria-label="PNG preview">
        <img src={preview} alt="Exported question and selected answers" onLoad={event => {
          const image = event.currentTarget
          setDimensions(`${image.naturalWidth} x ${image.naturalHeight} pixels`)
        }} onError={() => { setPreview(''); setError('The generated PNG could not be displayed. Try again or use another browser.') }} />
      </div>
      <p className="small">{dimensions}</p>
      <a className="png-download" href={preview} download={filename}>Download PNG</a>
      <a className="png-open" href={preview} target="_blank" rel="noopener noreferrer">Open PNG in a new tab</a>
      <p className="small muted">On iPhone, use Download or open the PNG and use Share / Save Image.</p>
    </>}
    <div className="png-render-source" ref={source} aria-hidden="true">
      <MessageBubbles entries={messages} attachments={attachments} timezone={timezone}
        theme={theme} timestamps={timestamps} includeAttachments={includeAttachments} />
    </div>
  </dialog>
}
