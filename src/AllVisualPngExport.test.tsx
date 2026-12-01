import { cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { unzipSync, ZipPassThrough } from 'fflate'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AllVisualPngExport } from './AllVisualPngExport'
import type { VisualExportData } from './AllVisualPngExport'
import { getCleanup } from './lib/api'
import { initialMapState } from './lib/questionMap'
import { renderVisualPng } from './lib/visualPng'

vi.mock('./lib/api', async importOriginal => ({
  ...await importOriginal<typeof import('./lib/api')>(), getCleanup: vi.fn(),
}))
vi.mock('./lib/visualPng', async importOriginal => ({
  ...await importOriginal<typeof import('./lib/visualPng')>(), renderVisualPng: vi.fn(),
}))
const created: Blob[] = []
const revokeUrl = vi.fn()
const png = () => new Blob(['png-bytes'], { type: 'image/png' })
function fixture(): VisualExportData {
  const question = {
    id: 'q1', kind: 'question' as const, parent: '', text: 'Public question', day: '2024-02-29',
    sentAt: '2024-02-29T12:00:00Z', favorite: false, excluded: false, tags: ['tag'],
  }
  return {
    year: 2024, mapState: { ...initialMapState(), search: 'Public', tags: ['tag'], viewport: { x: 100, y: 200, zoom: 4 } },
    workspace: {
      revision: 1, start: '', end: '', timezone: 'UTC', exports: [], messages: [], attachments: [],
      missingDays: [], multipleDays: {}, duplicateQuestionCount: 0,
      entries: [question, { ...question, id: 'q2', day: '2026-03-07' }],
      tags: [{ id: 'tag', name: 'Topic', description: '', questionCount: 2 }],
    },
  }
}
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
  Object.defineProperty(HTMLDialogElement.prototype, 'showModal', {
    configurable: true, value: function (this: HTMLDialogElement) { this.open = true },
  })
  Object.defineProperty(HTMLDialogElement.prototype, 'close', {
    configurable: true, value: function (this: HTMLDialogElement) { this.open = false },
  })
  const NativeURL = URL
  vi.stubGlobal('URL', class extends NativeURL {
    static createObjectURL(blob: Blob) { created.push(blob); return `blob:visual-${created.length}` }
    static revokeObjectURL = revokeUrl
  })
  vi.mocked(getCleanup).mockResolvedValue(fixture().workspace)
  vi.mocked(renderVisualPng).mockImplementation(async () => png())
})
afterEach(() => {
  cleanup()
  Reflect.deleteProperty(HTMLDialogElement.prototype, 'showModal')
  Reflect.deleteProperty(HTMLDialogElement.prototype, 'close')
  vi.unstubAllGlobals(); vi.restoreAllMocks(); vi.clearAllMocks()
})
async function open(data: VisualExportData | null = fixture()) {
  const result = render(<AllVisualPngExport data={data} />)
  const actions = userEvent.setup()
  await actions.click(screen.getByRole('button', { name: 'Export all PNGs' }))
  await screen.findByRole('dialog')
  return { ...result, actions }
}

describe('export all visual PNGs', { timeout: 15000 }, () => {
  it('creates one ZIP with all 11 named PNGs, a shared background, selected year and all four filtered map views', async () => {
    const { actions } = await open()
    expect(screen.queryByRole('button', { name: /^Export PNG:/ })).toBeNull()
    await actions.selectOptions(screen.getByLabelText('Background'), 'dark')
    await actions.click(screen.getByRole('button', { name: 'Generate ZIP' }))
    const download = await screen.findByRole('link', { name: 'Download ZIP' }, { timeout: 10000 })
    expect(download.getAttribute('download')).toBe('calder-all-visuals.zip')
    expect(renderVisualPng).toHaveBeenCalledTimes(11)
    const calls = vi.mocked(renderVisualPng).mock.calls
    for (const [, theme] of calls) expect(theme).toBe('dark')
    const calendar = calls.find(([node]) => node.querySelector('.stats-calendar'))![0]
    expect(calendar.dataset.calendarLayout).toBeUndefined()
    expect(calendar.querySelectorAll('.stats-day')).toHaveLength(366)
    expect(calendar.querySelector('h2')?.textContent).toBe('Year calendar 2024')
    for (const [node] of calls.slice(7)) {
      expect(node.textContent).toContain('Search: Public')
      expect(node.textContent).toContain('Tags (match all): Topic')
    }
    expect(calls[7][0].querySelector('[data-visual-viewport]')?.hasAttribute('transform')).toBe(false)
    expect(calls[8][0].querySelector('.map-matrix')).not.toBeNull()
    expect(calls[9][0].textContent).toContain('Tags over time')
    expect(calls[10][0].querySelector('.map-groups')).not.toBeNull()
    const files = unzipSync(new Uint8Array(await created[0].arrayBuffer()))
    expect(Object.keys(files)).toHaveLength(11)
    expect(files['calder-calendar-2024.png']).toBeTruthy()
    expect(files['calder-monthly-totals-2024.png']).toBeTruthy()
    expect(files['calder-question-network.png']).toBeTruthy()
    expect(files['calder-tag-cooccurrence.png']).toBeTruthy()
    expect(files['calder-tags-over-time.png']).toBeTruthy()
    expect(files['calder-question-groups.png']).toBeTruthy()
    for (const bytes of Object.values(files)) expect(new TextDecoder().decode(bytes)).toBe('png-bytes')
    await actions.selectOptions(screen.getByLabelText('Background'), 'transparent')
    expect(screen.getByText('11 PNGs in this ZIP. Background: dark.')).toBeTruthy()
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false)
    await actions.click(screen.getByRole('button', { name: 'Generate ZIP again' }))
    expect(confirm).toHaveBeenCalled()
    expect(created).toHaveLength(1)
  })

  it('applies the PowerPoint layout only to the calendar while retaining every month and day', async () => {
    const { actions } = await open()
    await actions.selectOptions(screen.getByLabelText('Calendar layout'), 'widescreen')
    await actions.click(screen.getByRole('button', { name: 'Generate ZIP' }))
    await screen.findByRole('link', { name: 'Download ZIP' }, { timeout: 10000 })
    const calls = vi.mocked(renderVisualPng).mock.calls
    const calendar = calls.find(([node]) => node.querySelector('.stats-calendar'))![0]
    expect(calendar.dataset.calendarLayout).toBe('widescreen')
    expect(calendar.querySelectorAll('.stats-month')).toHaveLength(12)
    expect(calendar.querySelectorAll('.stats-day')).toHaveLength(366)
    expect(calendar.textContent).toContain('Question with answers')
    expect(calls.filter(([node]) => node.dataset.calendarLayout)).toHaveLength(1)
    const files = unzipSync(new Uint8Array(await created[0].arrayBuffer()))
    expect(files['calder-calendar-2024.png']).toBeTruthy()
    expect(Object.keys(files)).toHaveLength(11)
  })

  it('loads current saved records even without previously visiting Stats or Map, and includes explicit empty states', async () => {
    const workspace = fixture().workspace
    workspace.entries = []
    vi.mocked(getCleanup).mockResolvedValue(workspace)
    const { actions } = await open(null)
    await actions.click(screen.getByRole('button', { name: 'Generate ZIP' }))
    await screen.findByRole('link', { name: 'Download ZIP' }, { timeout: 10000 })
    expect(getCleanup).toHaveBeenCalledOnce()
    expect(renderVisualPng).toHaveBeenCalledTimes(11)
    const calls = vi.mocked(renderVisualPng).mock.calls
    expect(calls.slice(7).every(([node]) => /No questions|No tagged questions/.test(node.textContent || ''))).toBe(true)
  })

  it('continues past individual failures but reports a partial ZIP and no empty success archive', async () => {
    vi.mocked(renderVisualPng).mockRejectedValueOnce(new Error('Visual too large'))
    const { actions } = await open()
    await actions.click(screen.getByRole('button', { name: 'Generate ZIP' }))
    const download = await screen.findByRole('link', { name: 'Download ZIP' }, { timeout: 10000 })
    expect(download.getAttribute('download')).toBe('calder-all-visuals-partial.zip')
    expect(screen.getByRole('alert').textContent).toContain('Collection summary: Visual too large')
    expect(screen.getByText(/11 of 11 completed; 10 succeeded; 1 failed/)).toBeTruthy()
    const files = unzipSync(new Uint8Array(await created[0].arrayBuffer()))
    expect(Object.keys(files)).toHaveLength(10)
    vi.spyOn(window, 'confirm').mockReturnValue(true)
    vi.mocked(renderVisualPng).mockRejectedValue(new Error('Failed'))
    await actions.click(screen.getByRole('button', { name: 'Generate ZIP again' }))
    await screen.findByText(/No ZIP was created/, {}, { timeout: 10000 })
    expect(screen.queryByRole('link', { name: 'Download ZIP' })).toBeNull()
    expect(revokeUrl).toHaveBeenCalledWith('blob:visual-1')
  })

  it('renders sequentially, cancels and finalizes completed PNGs, locks settings and warns before leaving', async () => {
    vi.mocked(renderVisualPng).mockResolvedValueOnce(png()).mockImplementationOnce((_node, _theme, signal) =>
      new Promise((_resolve, reject) => signal.addEventListener('abort', () => reject(new Error('Aborted')), { once: true })))
    const { actions } = await open()
    await actions.click(screen.getByRole('button', { name: 'Generate ZIP' }))
    await waitFor(() => expect(renderVisualPng).toHaveBeenCalledTimes(2))
    expect(screen.getByLabelText('Background').matches(':disabled')).toBe(true)
    const unload = new Event('beforeunload', { cancelable: true })
    window.dispatchEvent(unload)
    expect(unload.defaultPrevented).toBe(true)
    vi.spyOn(window, 'confirm').mockReturnValue(false)
    await actions.click(screen.getByRole('button', { name: 'Close' }))
    expect(screen.getByRole('dialog')).toBeTruthy()
    await actions.click(screen.getByRole('button', { name: 'Cancel generation' }))
    await screen.findByRole('link', { name: 'Download ZIP' })
    expect(screen.getByText(/Cancelled: 1 of 11 completed; 1 succeeded; 0 failed/)).toBeTruthy()
    expect(renderVisualPng).toHaveBeenCalledTimes(2)
    expect(Object.keys(unzipSync(new Uint8Array(await created[0].arrayBuffer())))).toHaveLength(1)
  })

  it('aborts on unmount, ignores late rendering, and releases a downloaded ZIP when closed', async () => {
    let finish: (blob: Blob) => void = () => { throw new Error('Render not started') }
    vi.mocked(renderVisualPng).mockImplementationOnce(() => new Promise(resolve => { finish = resolve }))
    const first = await open()
    await first.actions.click(screen.getByRole('button', { name: 'Generate ZIP' }))
    const signal = vi.mocked(renderVisualPng).mock.calls[0][2]
    first.unmount()
    expect(signal.aborted).toBe(true)
    finish(png())
    await waitFor(() => expect(created).toHaveLength(0))
    const second = await open()
    await second.actions.click(screen.getByRole('button', { name: 'Generate ZIP' }))
    const download = await screen.findByRole('link', { name: 'Download ZIP' }, { timeout: 10000 })
    download.addEventListener('click', event => event.preventDefault())
    await second.actions.click(download)
    await second.actions.click(screen.getByRole('button', { name: 'Close' }))
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(revokeUrl).toHaveBeenCalledWith('blob:visual-1')
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Export all PNGs' }))
  })

  it('surfaces data loading and archive failures explicitly', async () => {
    vi.mocked(getCleanup).mockRejectedValueOnce(new Error('Sign in again'))
    const { unmount } = render(<AllVisualPngExport data={null} />)
    const actions = userEvent.setup()
    await actions.click(screen.getByRole('button', { name: 'Export all PNGs' }))
    expect((await screen.findByRole('alert')).textContent).toContain('Sign in again')
    expect(screen.queryByRole('dialog')).toBeNull()
    unmount()
    await open()
    vi.spyOn(ZipPassThrough.prototype, 'push').mockImplementation(() => { throw new Error('Archive full') })
    await actions.click(screen.getByRole('button', { name: 'Generate ZIP' }))
    expect((await screen.findByRole('alert')).textContent).toContain('Could not create the ZIP: Archive full')
    expect(screen.queryByRole('link', { name: 'Download ZIP' })).toBeNull()
  })
})
