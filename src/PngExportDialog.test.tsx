import { cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { PngExportDialog } from './PngExportDialog'
import type { CleanupAttachment, CleanupEntry } from './lib/api'
import { renderExchangePng } from './lib/png'

vi.mock('./lib/png', async importOriginal => ({
  ...await importOriginal<typeof import('./lib/png')>(),
  renderExchangePng: vi.fn(),
}))

const question: CleanupEntry = {
  id: 'question-1', kind: 'question', parent: '', text: 'Question text\nSecond line',
  sentAt: '2026-03-08T04:30:00Z', day: '2026-03-07', excluded: false, favorite: false, tags: [],
}
const answer: CleanupEntry = {
  ...question, id: 'answer-1', kind: 'answer', parent: question.id, text: 'First answer',
  sentAt: '2026-03-08T05:30:00Z',
}
const attachments: CleanupAttachment[] = [
  { id: 'file-1', entry: question.id, source: '', name: 'photo.png', byteSize: 10, url: '/api/cleanup/attachments/file-1/' },
  { id: 'file-2', entry: answer.id, source: '', name: 'clip.mov', byteSize: 10, url: '/api/cleanup/attachments/file-2/' },
]
const createUrl = vi.fn(() => 'blob:fixture-png')
const revokeUrl = vi.fn()

beforeEach(() => {
  Object.defineProperty(HTMLDialogElement.prototype, 'showModal', {
    configurable: true, value: function (this: HTMLDialogElement) { this.open = true },
  })
  Object.defineProperty(HTMLDialogElement.prototype, 'close', {
    configurable: true, value: function (this: HTMLDialogElement) { this.open = false },
  })
  const NativeURL = URL
  vi.stubGlobal('URL', class extends NativeURL {
    static createObjectURL = createUrl
    static revokeObjectURL = revokeUrl
  })
  vi.mocked(renderExchangePng).mockResolvedValue(new Blob(['png'], { type: 'image/png' }))
})
afterEach(() => {
  cleanup()
  Reflect.deleteProperty(HTMLDialogElement.prototype, 'showModal')
  Reflect.deleteProperty(HTMLDialogElement.prototype, 'close')
  vi.unstubAllGlobals(); vi.restoreAllMocks(); vi.clearAllMocks()
})

function setup(entries = [question, answer]) {
  const close = vi.fn()
  const result = render(<PngExportDialog question={question} entries={entries}
    attachments={attachments} timezone="America/Toronto" onClose={close} />)
  return { ...result, close }
}

describe('PNG export dialog', () => {
  it('prepares an exact downloadable preview with defaults and ordered active answers only', async () => {
    setup([question, { ...answer, id: 'late', text: 'Later answer', sentAt: '2026-03-09T05:30:00Z' },
      answer, { ...answer, id: 'excluded', excluded: true, text: 'Excluded answer' },
      { ...answer, id: 'unmatched', parent: '', text: 'Unmatched answer' }])
    expect((screen.getByLabelText('Include answers') as HTMLInputElement).checked).toBe(true)
    expect((screen.getByLabelText('Show timestamps') as HTMLInputElement).checked).toBe(true)
    expect((screen.getByLabelText('Include attachments') as HTMLInputElement).checked).toBe(true)
    expect((screen.getByLabelText('Theme') as HTMLSelectElement).value).toBe('light')
    const download = await screen.findByRole('link', { name: 'Download PNG' })
    expect(download.getAttribute('href')).toBe('blob:fixture-png')
    expect(download.getAttribute('download')).toBe('calder-question-2026-03-07-question.png')
    const source = vi.mocked(renderExchangePng).mock.calls[0][0]
    expect(Array.from(source.querySelectorAll('.exchange-text'), node => node.textContent))
      .toEqual(['Question text\nSecond line', 'First answer', 'Later answer'])
    expect(source.textContent).not.toContain('Excluded answer')
    expect(source.textContent).not.toContain('Unmatched answer')
    expect(source.querySelectorAll('time')).toHaveLength(3)
    expect(source.textContent).toContain('Mar 7, 2026')
    expect(source.querySelector('img')?.src).toContain('/api/cleanup/attachments/file-1/?preview=1')
    expect(source.textContent).toContain('Video: clip.mov')
  })

  it('regenerates on each option and revokes old URLs instead of downloading stale content', async () => {
    const actions = userEvent.setup()
    const { unmount } = setup()
    await screen.findByRole('link', { name: 'Download PNG' })
    await actions.click(screen.getByLabelText('Include answers'))
    expect(screen.queryByRole('link', { name: 'Download PNG' })).toBeNull()
    await screen.findByRole('link', { name: 'Download PNG' })
    expect(vi.mocked(renderExchangePng).mock.lastCall?.[0].textContent).not.toContain('First answer')
    await actions.click(screen.getByLabelText('Show timestamps'))
    await screen.findByRole('link', { name: 'Download PNG' })
    expect(vi.mocked(renderExchangePng).mock.lastCall?.[0].querySelector('time')).toBeNull()
    await actions.click(screen.getByLabelText('Include attachments'))
    await screen.findByRole('link', { name: 'Download PNG' })
    expect(vi.mocked(renderExchangePng).mock.lastCall?.[0].querySelector('img')).toBeNull()
    await actions.selectOptions(screen.getByLabelText('Theme'), 'transparent')
    await screen.findByRole('link', { name: 'Download PNG' })
    expect(vi.mocked(renderExchangePng).mock.lastCall?.[0].className).toContain('exchange-transparent')
    await actions.selectOptions(screen.getByLabelText('Theme'), 'dark')
    await screen.findByRole('link', { name: 'Download PNG' })
    expect(vi.mocked(renderExchangePng).mock.lastCall?.[0].className).toContain('exchange-dark')
    unmount()
    expect(revokeUrl).toHaveBeenCalledTimes(6)
  })

  it('disables answer inclusion for unanswered questions and closes on request', async () => {
    const { close } = setup([question])
    const checkbox = screen.getByLabelText('Include answers') as HTMLInputElement
    expect(checkbox.disabled).toBe(true)
    expect(checkbox.checked).toBe(false)
    await userEvent.click(screen.getByRole('button', { name: 'Close' }))
    expect(close).toHaveBeenCalledOnce()
  })

  it('supports attachment-only questions and makes omitted media explicit', async () => {
    const attachmentOnly = { ...question, text: '' }
    render(<PngExportDialog question={attachmentOnly} entries={[attachmentOnly]}
      attachments={attachments} timezone="America/Toronto" onClose={vi.fn()} />)
    await screen.findByRole('link', { name: 'Download PNG' })
    expect(vi.mocked(renderExchangePng).mock.lastCall?.[0].querySelector('img')).not.toBeNull()
    await userEvent.click(screen.getByLabelText('Include attachments'))
    await screen.findByRole('link', { name: 'Download PNG' })
    expect(vi.mocked(renderExchangePng).mock.lastCall?.[0].textContent).toContain('Attachments not included')
  })

  it('shows rendering failures and allows retry without a success-shaped download', async () => {
    vi.mocked(renderExchangePng).mockRejectedValueOnce(new Error('Could not load "photo.png" (404).'))
    setup()
    expect((await screen.findByRole('alert')).textContent).toContain('photo.png')
    expect(screen.queryByRole('link', { name: 'Download PNG' })).toBeNull()
    await userEvent.click(screen.getByRole('button', { name: 'Retry PNG' }))
    await screen.findByRole('link', { name: 'Download PNG' })
  })

  it('ignores a completed render after options change and aborts on close', async () => {
    let finish: ((blob: Blob) => void) | undefined
    vi.mocked(renderExchangePng).mockImplementationOnce(() => new Promise(resolve => { finish = resolve }))
    const { unmount } = setup()
    await waitFor(() => expect(renderExchangePng).toHaveBeenCalledOnce())
    const signal = vi.mocked(renderExchangePng).mock.calls[0][1]
    await userEvent.click(screen.getByLabelText('Include answers'))
    expect(signal.aborted).toBe(true)
    finish?.(new Blob(['old']))
    await screen.findByRole('link', { name: 'Download PNG' })
    expect(createUrl).toHaveBeenCalledTimes(1)
    const currentSignal = vi.mocked(renderExchangePng).mock.lastCall?.[1]
    unmount()
    expect(currentSignal?.aborted).toBe(true)
  })
})
