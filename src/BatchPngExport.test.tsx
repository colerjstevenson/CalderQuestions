import { cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { unzipSync, ZipPassThrough } from 'fflate'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { BatchPngExport } from './BatchPngExport'
import type { CleanupEntry, CleanupWorkspace } from './lib/api'
import { renderExchangePng } from './lib/png'
import { renderExchangeSlide } from './lib/batchPptx'

vi.mock('./lib/png', async importOriginal => ({
  ...await importOriginal<typeof import('./lib/png')>(), renderExchangePng: vi.fn(),
}))
vi.mock('./lib/batchPptx', async importOriginal => ({
  ...await importOriginal<typeof import('./lib/batchPptx')>(), renderExchangeSlide: vi.fn(),
}))

const slideImage = {
  width: 1, height: 1, answerTop: null, answers: null,
  question: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=',
}

const q1: CleanupEntry = {
  id: 'question-1', kind: 'question', parent: '', text: 'Favorite question',
  sentAt: '2026-03-07T12:00:00Z', day: '2026-03-07', excluded: false, favorite: true, tags: ['tag1', 'tag2'],
}
const q2 = { ...q1, id: 'question-2', day: '2026-03-08', text: 'Other question', favorite: false, tags: [] }
const a1: CleanupEntry = { ...q1, id: 'answer-1', kind: 'answer', parent: q1.id, text: 'Searchable answer', tags: [] }
function fixture(): CleanupWorkspace {
  return {
    revision: 1, timezone: 'America/Toronto', start: '', end: '', exports: [], messages: [],
    missingDays: [], multipleDays: {}, duplicateQuestionCount: 0,
    entries: [q1, q2, a1, { ...q1, id: 'excluded', excluded: true, text: 'Excluded question' },
      { ...a1, id: 'excluded-answer', excluded: true, text: 'Hidden answer' },
      { ...a1, id: 'unmatched', parent: '', text: 'Unmatched answer' }],
    tags: [
      { id: 'tag1', name: 'Topic one', description: '', questionCount: 1 },
      { id: 'tag2', name: 'Topic two', description: '', questionCount: 1 },
    ], attachments: [],
  }
}
const created: Blob[] = []
const revokeUrl = vi.fn()
const png = () => new Blob(['png'], { type: 'image/png' })

beforeEach(() => {
  created.length = 0
  vi.stubGlobal('Blob', class extends Blob {
    arrayBuffer(): Promise<ArrayBuffer> {
      return new Promise((resolve, reject) => {
        const reader = new FileReader()
        reader.onload = () => resolve(reader.result as ArrayBuffer)
        reader.onerror = () => reject(reader.error)
        reader.readAsArrayBuffer(this)
      })
    }
  })
  const NativeURL = URL
  vi.stubGlobal('URL', class extends NativeURL {
    static createObjectURL(blob: Blob) { created.push(blob); return `blob:batch-${created.length}` }
    static revokeObjectURL = revokeUrl
  })
  vi.mocked(renderExchangePng).mockImplementation(async () => png())
  vi.mocked(renderExchangeSlide).mockResolvedValue(slideImage)
})
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); vi.clearAllMocks() })

describe('batch PNG export', () => {
  it('exports selected hidden questions to PowerPoint in sort order using shared settings', async () => {
    const workspace = fixture()
    workspace.entries.push({ ...a1, id: 'later-answer', text: 'Later answer', sentAt: '2026-03-08T12:00:00Z' })
    const layouts: HTMLElement[] = []
    vi.mocked(renderExchangeSlide).mockImplementation(async node => {
      layouts.push(node.cloneNode(true) as HTMLElement)
      return slideImage
    })
    render(<BatchPngExport workspace={workspace} />)
    const actions = userEvent.setup()
    expect(screen.getByRole('button', { name: 'Generate PowerPoint (0 questions)' }).matches(':disabled')).toBe(true)
    await actions.click(screen.getByRole('button', { name: 'Select all matching' }))
    await actions.selectOptions(screen.getByLabelText('Sort questions'), 'date-newest')
    await actions.type(screen.getByLabelText('Search questions'), 'Other')
    await actions.selectOptions(screen.getByLabelText('Theme'), 'dark')
    await actions.click(screen.getByLabelText('Show timestamps'))
    await actions.click(screen.getByLabelText('Include attachments'))
    await actions.click(screen.getByRole('button', { name: 'Generate PowerPoint (2 questions)' }))
    const link = await screen.findByRole('link', { name: 'Download PowerPoint' })
    expect(link.getAttribute('download')).toBe('calder-questions.pptx')
    expect(renderExchangePng).not.toHaveBeenCalled()
    expect(layouts.map(node => node.querySelector('.exchange-text')?.textContent)).toEqual(['Other question', 'Favorite question'])
    expect(layouts[1].textContent).toContain('Later answer')
    expect(layouts[1].textContent).not.toMatch(/Hidden answer|Unmatched answer/)
    for (const node of layouts) {
      expect(node.className).toContain('exchange-dark')
      expect(node.querySelector('time')).toBeNull()
    }
    const files = unzipSync(new Uint8Array(await created[0].arrayBuffer()))
    expect(Object.keys(files).filter(name => /^ppt\/slides\/slide\d+\.xml$/.test(name))).toHaveLength(2)
  })

  it('retries PowerPoint failures with original settings and retains the previous file while running', async () => {
    vi.mocked(renderExchangeSlide).mockRejectedValueOnce(new Error('Missing photo')).mockResolvedValueOnce(slideImage)
    const warning = vi.fn()
    const { unmount } = render(<BatchPngExport workspace={fixture()} onStateChange={warning} />)
    const actions = userEvent.setup()
    await actions.click(screen.getByRole('button', { name: 'Select all matching' }))
    await actions.click(screen.getByRole('button', { name: 'Generate PowerPoint (2 questions)' }))
    const link = await screen.findByRole('link', { name: 'Download PowerPoint' })
    expect(link.getAttribute('download')).toBe('calder-questions-partial.pptx')
    let finish: (value: typeof slideImage) => void = () => { throw new Error('Retry not started') }
    vi.mocked(renderExchangeSlide).mockImplementationOnce(() => new Promise(resolve => { finish = resolve }))
    await actions.selectOptions(screen.getByLabelText('Theme'), 'dark')
    await actions.click(screen.getByRole('button', { name: 'Retry failed questions' }))
    expect(screen.getByRole('link', { name: 'Download PowerPoint' }).getAttribute('href')).toBe('blob:batch-1')
    expect(screen.getByRole('button', { name: 'Generate ZIP (2 questions)' }).matches(':disabled')).toBe(true)
    expect(vi.mocked(renderExchangeSlide).mock.lastCall?.[0].className).toContain('exchange-light')
    finish(slideImage)
    await waitFor(() => expect(screen.getByRole('link', { name: 'Download PowerPoint' }).getAttribute('download')).toBe('calder-questions-retry.pptx'))
    expect(revokeUrl).toHaveBeenCalledWith('blob:batch-1')
    expect(warning).toHaveBeenLastCalledWith(true)
    unmount()
    expect(revokeUrl).toHaveBeenCalledWith('blob:batch-2')
  })

  it('requires confirmation before replacing an undownloaded file across formats', async () => {
    render(<BatchPngExport workspace={fixture()} />)
    const actions = userEvent.setup()
    await actions.click(screen.getByRole('button', { name: 'Select all matching' }))
    await actions.click(screen.getByRole('button', { name: 'Generate ZIP (2 questions)' }))
    await screen.findByRole('link', { name: 'Download ZIP' })
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false)
    await actions.click(screen.getByRole('button', { name: 'Generate PowerPoint (2 questions)' }))
    expect(confirm).toHaveBeenCalledWith(expect.stringContaining('undownloaded ZIP'))
    expect(renderExchangeSlide).not.toHaveBeenCalled()
    confirm.mockReturnValue(true)
    let finish: (value: typeof slideImage) => void = () => { throw new Error('Render not started') }
    vi.mocked(renderExchangeSlide).mockImplementationOnce(() => new Promise(resolve => { finish = resolve }))
    await actions.click(screen.getByRole('button', { name: 'Generate PowerPoint (2 questions)' }))
    await waitFor(() => expect(renderExchangeSlide).toHaveBeenCalledOnce())
    expect(screen.getByRole('link', { name: 'Download ZIP' })).toBeTruthy()
    finish(slideImage)
    await screen.findByRole('link', { name: 'Download PowerPoint' })
    expect(screen.queryByRole('link', { name: 'Download ZIP' })).toBeNull()
  })

  it('offers completed PowerPoint slides on cancellation and no file if every question fails', async () => {
    vi.mocked(renderExchangeSlide).mockResolvedValueOnce(slideImage).mockImplementationOnce((_node, signal) =>
      new Promise((_resolve, reject) => signal.addEventListener('abort', () => reject(new Error('Aborted')), { once: true })))
    const { unmount } = render(<BatchPngExport workspace={fixture()} />)
    const actions = userEvent.setup()
    await actions.click(screen.getByRole('button', { name: 'Select all matching' }))
    await actions.click(screen.getByRole('button', { name: 'Generate PowerPoint (2 questions)' }))
    await waitFor(() => expect(renderExchangeSlide).toHaveBeenCalledTimes(2))
    await actions.click(screen.getByRole('button', { name: 'Cancel generation' }))
    const link = await screen.findByRole('link', { name: 'Download PowerPoint' })
    expect(link.getAttribute('download')).toBe('calder-questions-partial.pptx')
    unmount()
    vi.mocked(renderExchangeSlide).mockRejectedValue(new Error('Image unavailable'))
    render(<BatchPngExport workspace={fixture()} />)
    await actions.click(screen.getByRole('button', { name: 'Select all matching' }))
    await actions.click(screen.getByRole('button', { name: 'Generate PowerPoint (2 questions)' }))
    await screen.findByText(/No PowerPoint was created for this run/)
    expect(screen.queryByRole('link', { name: 'Download PowerPoint' })).toBeNull()
  })

  it('does not publish PowerPoint results after unmount', async () => {
    let finish: (value: typeof slideImage) => void = () => { throw new Error('Render not started') }
    vi.mocked(renderExchangeSlide).mockImplementationOnce(() => new Promise(resolve => { finish = resolve }))
    const { unmount } = render(<BatchPngExport workspace={fixture()} />)
    const actions = userEvent.setup()
    await actions.click(screen.getByRole('button', { name: 'Select all matching' }))
    await actions.click(screen.getByRole('button', { name: 'Generate PowerPoint (2 questions)' }))
    await waitFor(() => expect(renderExchangeSlide).toHaveBeenCalledOnce())
    const signal = vi.mocked(renderExchangeSlide).mock.calls[0][1]
    unmount()
    expect(signal.aborted).toBe(true)
    finish(slideImage)
    await waitFor(() => expect(created).toHaveLength(0))
  })

  it('honors question-only settings and surfaces PowerPoint packaging errors without a download', async () => {
    const { default: PptxGenJS } = await import('pptxgenjs')
    vi.spyOn(PptxGenJS.prototype, 'write').mockRejectedValueOnce(new Error('Package full'))
    const texts: string[] = []
    vi.mocked(renderExchangeSlide).mockImplementation(async node => { texts.push(node.textContent || ''); return slideImage })
    render(<BatchPngExport workspace={fixture()} />)
    const actions = userEvent.setup()
    await actions.click(screen.getByRole('button', { name: 'Select all matching' }))
    await actions.click(screen.getByLabelText('Include answers'))
    await actions.click(screen.getByRole('button', { name: 'Generate PowerPoint (2 questions)' }))
    expect((await screen.findByRole('alert')).textContent).toContain('Could not create the PowerPoint: Package full')
    expect(texts.join(' ')).not.toContain('Searchable answer')
    expect(screen.queryByRole('link', { name: 'Download PowerPoint' })).toBeNull()
    expect(screen.queryByText(/Batch finished/)).toBeNull()
  })

  it('keeps checked questions across filters and supports Favorites, search, tags, unanswered and untagged', async () => {
    render(<BatchPngExport workspace={fixture()} />)
    const actions = userEvent.setup()
    expect(screen.queryByText('Excluded question')).toBeNull()
    expect((screen.getByRole('button', { name: 'Generate ZIP (0 questions)' }) as HTMLButtonElement).disabled).toBe(true)
    await actions.click(screen.getByLabelText('Favorites only'))
    await actions.click(screen.getByLabelText('Select question: Favorite question'))
    await actions.click(screen.getByLabelText('Favorites only'))
    await actions.type(screen.getByLabelText('Search questions'), 'Other')
    expect(screen.getByText('1 matching questions. 1 selected (1 hidden by filters).')).toBeTruthy()
    await actions.click(screen.getByRole('button', { name: 'Select all matching' }))
    expect(screen.getByText('1 matching questions. 2 selected (1 hidden by filters).')).toBeTruthy()
    await actions.clear(screen.getByLabelText('Search questions'))
    await actions.type(screen.getByLabelText('Search questions'), 'Searchable answer')
    expect(screen.queryByLabelText('Select question: Other question')).toBeNull()
    await actions.clear(screen.getByLabelText('Search questions'))
    await actions.click(screen.getByText('Filter by tags (match all selected)'))
    await actions.click(screen.getByLabelText('Topic one'))
    await actions.click(screen.getByLabelText('Topic two'))
    expect(screen.queryByLabelText('Select question: Other question')).toBeNull()
    await actions.click(screen.getByLabelText('Unanswered only'))
    expect(screen.getByText('No questions match these filters.')).toBeTruthy()
    await actions.click(screen.getByLabelText('Topic one'))
    await actions.click(screen.getByLabelText('Topic two'))
    await actions.click(screen.getByLabelText('Untagged only'))
    expect(screen.getByLabelText('Select question: Other question')).toBeTruthy()
    await actions.click(screen.getByRole('button', { name: 'Deselect matching' }))
    expect(screen.getByText('1 matching questions. 1 selected (1 hidden by filters).')).toBeTruthy()
    await actions.click(screen.getByRole('button', { name: 'Clear selection' }))
    expect(screen.getByRole('button', { name: 'Generate ZIP (0 questions)' })).toBeTruthy()
    expect(renderExchangePng).not.toHaveBeenCalled()
  })

  it('selects all matching beyond Show more, preserves selection when sorting, and generates a real ZIP', async () => {
    const workspace = fixture()
    workspace.entries = Array.from({ length: 51 }, (_, index) => ({
      ...q1, id: `q-${index}`, text: `Question ${index}`, tags: [],
    }))
    render(<BatchPngExport workspace={workspace} />)
    const actions = userEvent.setup()
    expect(screen.getAllByRole('checkbox', { name: /^Select question:/ })).toHaveLength(50)
    await actions.click(screen.getByRole('button', { name: 'Select all matching' }))
    await actions.selectOptions(screen.getByLabelText('Sort questions'), 'length-longest')
    await actions.click(screen.getByRole('button', { name: 'Generate ZIP (51 questions)' }))
    const download = await screen.findByRole('link', { name: 'Download ZIP' }, { timeout: 5000 })
    expect(download.getAttribute('download')).toBe('calder-questions.zip')
    expect(renderExchangePng).toHaveBeenCalledTimes(51)
    expect(Object.keys(unzipSync(new Uint8Array(await created[0].arrayBuffer())))).toHaveLength(51)
  })

  it('applies shared options to every exchange and preserves active answer ordering and exclusions', async () => {
    const workspace = fixture()
    workspace.entries.push({ ...a1, id: 'later', text: 'Later answer', sentAt: '2026-03-08T12:00:00Z' })
    render(<BatchPngExport workspace={workspace} />)
    const actions = userEvent.setup()
    const layouts: HTMLElement[] = []
    vi.mocked(renderExchangePng).mockImplementation(async node => { layouts.push(node.cloneNode(true) as HTMLElement); return png() })
    await actions.selectOptions(screen.getByLabelText('Theme'), 'transparent')
    await actions.click(screen.getByLabelText('Show timestamps'))
    await actions.click(screen.getByLabelText('Include attachments'))
    await actions.click(screen.getByRole('button', { name: 'Select all matching' }))
    await actions.click(screen.getByRole('button', { name: 'Generate ZIP (2 questions)' }))
    await screen.findByRole('link', { name: 'Download ZIP' })
    expect(layouts).toHaveLength(2)
    for (const layout of layouts) {
      expect(layout.className).toContain('exchange-transparent')
      expect(layout.querySelector('time')).toBeNull()
      expect(layout.textContent).not.toMatch(/Hidden answer|Unmatched answer/)
    }
    expect(Array.from(layouts[0].querySelectorAll('.exchange-text'), node => node.textContent))
      .toEqual(['Favorite question', 'Searchable answer', 'Later answer'])
    expect(layouts[1].querySelectorAll('.exchange-message')).toHaveLength(1)
  })

  it('continues after errors and retries only failures with original settings, retaining the old ZIP during retry', async () => {
    vi.mocked(renderExchangePng).mockRejectedValueOnce(new Error('Missing photo')).mockResolvedValueOnce(png())
    const warning = vi.fn()
    const { unmount } = render(<BatchPngExport workspace={fixture()} onStateChange={warning} />)
    const actions = userEvent.setup()
    await actions.click(screen.getByRole('button', { name: 'Select all matching' }))
    await actions.click(screen.getByRole('button', { name: 'Generate ZIP (2 questions)' }))
    const link = await screen.findByRole('link', { name: 'Download ZIP' })
    expect(link.getAttribute('download')).toBe('calder-questions-partial.zip')
    expect(screen.getByText(/Missing photo/)).toBeTruthy()
    expect(warning).toHaveBeenLastCalledWith(true)
    let finish: (blob: Blob) => void = () => { throw new Error('Retry not started') }
    vi.mocked(renderExchangePng).mockImplementationOnce(() => new Promise(resolve => { finish = resolve }))
    await actions.selectOptions(screen.getByLabelText('Theme'), 'dark')
    await actions.click(screen.getByRole('button', { name: 'Retry failed questions' }))
    expect(screen.getByRole('link', { name: 'Download ZIP' }).getAttribute('href')).toBe('blob:batch-1')
    expect(vi.mocked(renderExchangePng).mock.lastCall?.[0].className).toContain('exchange-light')
    expect(vi.mocked(renderExchangePng).mock.lastCall?.[0].textContent).toContain('Favorite question')
    expect(screen.getByLabelText('Theme').matches(':disabled')).toBe(true)
    finish(png())
    await waitFor(() => expect(screen.getByRole('link', { name: 'Download ZIP' }).getAttribute('download')).toBe('calder-questions-retry.zip'))
    expect(renderExchangePng).toHaveBeenCalledTimes(3)
    expect(revokeUrl).toHaveBeenCalledWith('blob:batch-1')
    const retryLink = screen.getByRole('link', { name: 'Download ZIP' })
    retryLink.addEventListener('click', event => event.preventDefault())
    await actions.click(retryLink)
    expect(warning).toHaveBeenLastCalledWith(false)
    unmount()
    expect(revokeUrl).toHaveBeenCalledWith('blob:batch-2')
  })

  it('shows all-failed results without a ZIP and can retry successfully', async () => {
    vi.mocked(renderExchangePng).mockRejectedValue(new Error('Image unavailable'))
    render(<BatchPngExport workspace={fixture()} />)
    const actions = userEvent.setup()
    await actions.click(screen.getByRole('button', { name: 'Select all matching' }))
    await actions.click(screen.getByRole('button', { name: 'Generate ZIP (2 questions)' }))
    await screen.findByText(/No ZIP was created for this run/)
    expect(screen.queryByRole('link', { name: 'Download ZIP' })).toBeNull()
    vi.mocked(renderExchangePng).mockResolvedValue(png())
    await actions.click(screen.getByRole('button', { name: 'Retry failed questions' }))
    await screen.findByRole('link', { name: 'Download ZIP' })
  })

  it('surfaces ZIP failures and never offers the broken archive', async () => {
    vi.spyOn(ZipPassThrough.prototype, 'push').mockImplementation(() => { throw new Error('Archive full') })
    render(<BatchPngExport workspace={fixture()} />)
    const actions = userEvent.setup()
    await actions.click(screen.getByRole('button', { name: 'Select all matching' }))
    await actions.click(screen.getByRole('button', { name: 'Generate ZIP (2 questions)' }))
    expect((await screen.findByRole('alert')).textContent).toContain('Could not create the ZIP: Archive full')
    expect(screen.queryByRole('link', { name: 'Download ZIP' })).toBeNull()
    expect(screen.queryByText(/Batch finished/)).toBeNull()
  })

  it('requires every selected tag and supports question-only dark exports', async () => {
    const workspace = fixture()
    workspace.entries.push({ ...q2, id: 'one-tag', text: 'Only first tag', tags: ['tag1'] })
    render(<BatchPngExport workspace={workspace} />)
    const actions = userEvent.setup()
    await actions.click(screen.getByText('Filter by tags (match all selected)'))
    await actions.click(screen.getByLabelText('Topic one'))
    expect(screen.getAllByRole('checkbox', { name: /^Select question:/ })).toHaveLength(2)
    await actions.click(screen.getByLabelText('Topic two'))
    expect(screen.getAllByRole('checkbox', { name: /^Select question:/ })).toHaveLength(1)
    await actions.click(screen.getByRole('button', { name: 'Select all matching' }))
    await actions.click(screen.getByLabelText('Include answers'))
    await actions.selectOptions(screen.getByLabelText('Theme'), 'dark')
    await actions.click(screen.getByRole('button', { name: 'Generate ZIP (1 questions)' }))
    await screen.findByRole('link', { name: 'Download ZIP' })
    const layout = vi.mocked(renderExchangePng).mock.lastCall?.[0]
    expect(layout?.className).toContain('exchange-dark')
    expect(layout?.textContent).not.toContain('Searchable answer')
  })

  it('cancels active rendering, offers completed images, and does not render pending questions', async () => {
    const workspace = fixture()
    workspace.entries.push({ ...q2, id: 'question-3' })
    vi.mocked(renderExchangePng).mockResolvedValueOnce(png()).mockImplementationOnce((_node, signal) =>
      new Promise((_resolve, reject) => signal.addEventListener('abort', () => reject(new Error('Aborted')), { once: true })))
    render(<BatchPngExport workspace={workspace} />)
    const actions = userEvent.setup()
    await actions.click(screen.getByRole('button', { name: 'Select all matching' }))
    await actions.click(screen.getByRole('button', { name: 'Generate ZIP (3 questions)' }))
    await waitFor(() => expect(renderExchangePng).toHaveBeenCalledTimes(2))
    const unload = new Event('beforeunload', { cancelable: true })
    window.dispatchEvent(unload)
    expect(unload.defaultPrevented).toBe(true)
    await actions.click(screen.getByRole('button', { name: 'Cancel generation' }))
    await screen.findByText(/Cancelled. 1 of 3 completed. 1 succeeded; 0 failed./)
    expect(screen.getByRole('link', { name: 'Download ZIP' }).getAttribute('download')).toBe('calder-questions-partial.zip')
    expect(renderExchangePng).toHaveBeenCalledTimes(2)
  })

  it('aborts on unmount and never publishes a late result', async () => {
    let finish: (blob: Blob) => void = () => { throw new Error('Render not started') }
    vi.mocked(renderExchangePng).mockImplementationOnce(() => new Promise(resolve => { finish = resolve }))
    const { unmount } = render(<BatchPngExport workspace={fixture()} />)
    const actions = userEvent.setup()
    await actions.click(screen.getByRole('button', { name: 'Select all matching' }))
    await actions.click(screen.getByRole('button', { name: 'Generate ZIP (2 questions)' }))
    const signal = vi.mocked(renderExchangePng).mock.calls[0][1]
    unmount()
    expect(signal.aborted).toBe(true)
    finish(png())
    await waitFor(() => expect(created).toHaveLength(0))
  })
})
