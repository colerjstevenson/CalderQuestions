import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { toBlob } from 'html-to-image'
import { exchangeEntries, PNG_MAX_HEIGHT, PNG_WIDTH, pngFilename, renderExchangePng, validatePngSize } from './png'
import type { CleanupEntry } from './api'

vi.mock('html-to-image', () => ({ toBlob: vi.fn() }))

beforeEach(() => {
  vi.stubGlobal('fetch', vi.fn())
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({
    width: PNG_WIDTH, height: 600, x: 0, y: 0, top: 0, left: 0, right: PNG_WIDTH, bottom: 600,
    toJSON: () => ({}),
  })
  Object.defineProperty(document, 'fonts', { configurable: true, value: { ready: Promise.resolve() } })
  vi.mocked(toBlob).mockResolvedValue(new Blob(['png'], { type: 'image/png' }))
})
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); vi.clearAllMocks() })

describe('PNG renderer', () => {
  it('orders equal-time replies deterministically and never includes other questions or unmatched replies', () => {
    const question: CleanupEntry = {
      id: 'q', kind: 'question', parent: '', text: 'Question', day: '2026-10-27',
      sentAt: '2026-10-27T14:00:00Z', excluded: false, favorite: false, tags: [],
    }
    const answer: CleanupEntry = { ...question, id: 'b', kind: 'answer', parent: 'q' }
    const entries = [answer, { ...answer, id: 'a' }, { ...answer, id: 'excluded', excluded: true },
      { ...answer, id: 'unmatched', parent: '' }, { ...question, id: 'other' }]
    expect(exchangeEntries(question, entries, true).map(entry => entry.id)).toEqual(['q', 'a', 'b'])
    expect(exchangeEntries(question, entries, false)).toEqual([question])
  })

  it('allows the exact size limit and rejects taller, empty, or incorrect-width exports', () => {
    expect(() => validatePngSize(1080, PNG_MAX_HEIGHT)).not.toThrow()
    expect(() => validatePngSize(1080, PNG_MAX_HEIGHT + 1)).toThrow('too tall')
    for (const height of [0, -1, NaN, Infinity, 1.1]) {
      expect(() => validatePngSize(1080, height)).toThrow('measured')
    }
    expect(() => validatePngSize(1079, 600)).toThrow('measured')
  })

  it('renders at exactly 1080px, without device scaling, then removes the temporary layout', async () => {
    const blob = await renderExchangePng(document.createElement('div'), new AbortController().signal)
    expect(blob.type).toBe('image/png')
    expect(toBlob).toHaveBeenCalledWith(expect.any(HTMLElement), expect.objectContaining({
      width: 1080, height: 600, canvasWidth: 1080, canvasHeight: 600, pixelRatio: 1, skipAutoScale: true,
    }))
    expect(document.querySelector('.png-render-source')).toBeNull()
  })

  it('measures the first answer boundary on the rendered clone and rejects invalid boundaries', async () => {
    const node = document.createElement('div')
    node.innerHTML = '<div class="exchange-question">Question</div><div class="exchange-answer">Answer one</div><div class="exchange-answer">Answer two</div>'
    const bounds = node.getBoundingClientRect()
    vi.mocked(HTMLElement.prototype.getBoundingClientRect).mockImplementation(function (this: HTMLElement) {
      return this.classList.contains('exchange-answer') ? { ...bounds, top: 240 } : bounds
    })
    const layout = vi.fn()
    await renderExchangePng(node, new AbortController().signal, layout)
    expect(layout).toHaveBeenCalledWith({ width: 1080, height: 600, answerTop: 240 })
    vi.mocked(HTMLElement.prototype.getBoundingClientRect).mockReturnValue(bounds)
    await expect(renderExchangePng(node, new AbortController().signal, layout)).rejects.toThrow('answer layout')
  })

  it('blocks unavailable image downloads instead of letting the renderer omit them', async () => {
    const node = document.createElement('div')
    node.innerHTML = '<img src="/api/cleanup/attachments/file/?preview=1" alt="missing.png">'
    vi.mocked(fetch).mockResolvedValue(new Response('', { status: 404 }))
    await expect(renderExchangePng(node, new AbortController().signal)).rejects.toThrow('missing.png')
    expect(toBlob).not.toHaveBeenCalled()
    expect(document.querySelector('.png-render-source')).toBeNull()
  })

  it('rejects external images before making a fetch', async () => {
    const node = document.createElement('div')
    node.innerHTML = '<img src="https://example.com/image.png">'
    await expect(renderExchangePng(node, new AbortController().signal)).rejects.toThrow('private local')
    expect(fetch).not.toHaveBeenCalled()
  })

  it('rejects a sign-in page returned in place of a private image', async () => {
    const node = document.createElement('div')
    node.innerHTML = '<img src="/api/cleanup/attachments/file/" alt="photo.png">'
    vi.mocked(fetch).mockResolvedValue(new Response('Sign in', { headers: { 'Content-Type': 'text/html' } }))
    await expect(renderExchangePng(node, new AbortController().signal)).rejects.toThrow('not a supported image')
    expect(toBlob).not.toHaveBeenCalled()
  })

  it('does not allocate an oversized canvas or return a null/invalid PNG as success', async () => {
    vi.mocked(HTMLElement.prototype.getBoundingClientRect).mockReturnValueOnce({
      ...document.createElement('div').getBoundingClientRect(), height: PNG_MAX_HEIGHT + 1,
    })
    await expect(renderExchangePng(document.createElement('div'), new AbortController().signal)).rejects.toThrow('too tall')
    expect(toBlob).not.toHaveBeenCalled()
    vi.mocked(toBlob).mockResolvedValueOnce(null)
    await expect(renderExchangePng(document.createElement('div'), new AbortController().signal)).rejects.toThrow('could not create')
    vi.mocked(toBlob).mockResolvedValueOnce(new Blob(['wrong'], { type: 'image/jpeg' }))
    await expect(renderExchangePng(document.createElement('div'), new AbortController().signal)).rejects.toThrow('could not create')
  })

  it('stops cancelled work and generates a safe, useful filename', async () => {
    const controller = new AbortController()
    controller.abort()
    await expect(renderExchangePng(document.createElement('div'), controller.signal)).rejects.toThrow('interrupted')
    expect(pngFilename('2026-10-27', 'abc/def:12')).toBe('calder-question-2026-10-27-abcdef12.png')
  })
})
