import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { CleanupEntry } from './api'
import { addAnswerAnimations, generateBatchPptx, PPTX_MIME, renderExchangeSlide, slidePlacement } from './batchPptx'
import type { SlideImage } from './batchPptx'
import { renderExchangePng } from './png'

vi.mock('./png', async importOriginal => ({
  ...await importOriginal<typeof import('./png')>(), renderExchangePng: vi.fn(),
}))

const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII='
const question: CleanupEntry = {
  id: 'q1', kind: 'question', parent: '', text: 'First question', day: '2026-03-07',
  sentAt: '2026-03-07T12:00:00Z', excluded: false, favorite: false, tags: [],
}
const questions = [question, { ...question, id: 'q2', text: 'Second question' }]
const staticImage: SlideImage = { width: 1, height: 1, answerTop: null, question: png, answers: null }
const answeredImage: SlideImage = { width: 1, height: 2, answerTop: 1, question: png, answers: png }
const signal = () => new AbortController().signal
const xml = (bytes: Uint8Array) => new DOMParser().parseFromString(strFromU8(bytes), 'application/xml')
const elements = (doc: Document, tag: string) => Array.from(doc.getElementsByTagNameNS('*', tag))
const archive = async (blob: Blob) => unzipSync(new Uint8Array(await blob.arrayBuffer()))

beforeEach(() => {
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
})
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); vi.clearAllMocks() })

describe('PowerPoint packaging', () => {
  it('creates a real 16:9 deck in selection order with exact image bytes and one answer click', async () => {
    const render = vi.fn().mockResolvedValueOnce(answeredImage).mockResolvedValueOnce(staticImage)
    const result = await generateBatchPptx(questions, render, signal(), vi.fn(), 'dark')
    expect(result.succeeded).toBe(2)
    expect(result.blob?.type).toBe(PPTX_MIME)
    const files = await archive(result.blob!)
    const size = elements(xml(files['ppt/presentation.xml']), 'sldSz')[0]
    expect(size.getAttribute('cx')).toBe('9144000')
    expect(size.getAttribute('cy')).toBe('5143500')
    const first = xml(files['ppt/slides/slide1.xml'])
    const second = xml(files['ppt/slides/slide2.xml'])
    expect(elements(first, 'pic')).toHaveLength(2)
    expect(elements(second, 'pic')).toHaveLength(1)
    expect(strFromU8(files['ppt/slides/slide1.xml'])).toContain('First question')
    expect(strFromU8(files['ppt/slides/slide2.xml'])).toContain('Second question')
    expect(elements(first, 'srgbClr')[0].getAttribute('val')).toBe('111111')
    const answerId = elements(first, 'cNvPr').find(node => node.getAttribute('name') === 'calder-answer-reveal')!.getAttribute('id')
    expect(elements(first, 'spTgt').map(node => node.getAttribute('spid'))).toEqual([answerId])
    const entrance = elements(first, 'cTn').find(node => node.getAttribute('nodeType') === 'clickEffect')!
    expect(entrance.getAttribute('presetClass')).toBe('entr')
    expect(entrance.getAttribute('presetID')).toBe('1')
    expect(elements(first, 'cTn').filter(node => node.getAttribute('nodeType') === 'clickEffect')).toHaveLength(1)
    expect(elements(first, 'cond').some(node => node.getAttribute('delay') === 'indefinite')).toBe(true)
    expect(elements(first, 'cond').some(node => node.getAttribute('evt') === 'onNext')).toBe(true)
    expect(elements(first, 'attrName')[0].textContent).toBe('style.visibility')
    expect(elements(first, 'strVal')[0].getAttribute('val')).toBe('visible')
    expect(elements(second, 'timing')).toHaveLength(0)
    const media = Object.entries(files).filter(([name]) => name.startsWith('ppt/media/') && name.endsWith('.png'))
    expect(media.length).toBeGreaterThan(0)
    const expected = Uint8Array.from(atob(png.split(',')[1]), char => char.charCodeAt(0))
    for (const [, bytes] of media) expect(bytes).toEqual(expected)
    const shapes = elements(first, 'pic').map(picture => picture.getElementsByTagNameNS('*', 'xfrm')[0])
    const questionOffset = shapes[0].getElementsByTagNameNS('*', 'off')[0]
    const answerOffset = shapes[1].getElementsByTagNameNS('*', 'off')[0]
    const questionSize = shapes[0].getElementsByTagNameNS('*', 'ext')[0]
    expect(questionOffset.getAttribute('x')).toBe(answerOffset.getAttribute('x'))
    expect(Number(answerOffset.getAttribute('y'))).toBe(Number(questionOffset.getAttribute('y')) + Number(questionSize.getAttribute('cy')))
    expect(elements(first, 'srcRect')).toHaveLength(0)
  })

  it.each(['light', 'transparent'] as const)('uses white slide backgrounds for %s and no animation without answers', async theme => {
    const result = await generateBatchPptx([question], async () => staticImage, signal(), vi.fn(), theme)
    const files = await archive(result.blob!)
    const slide = xml(files['ppt/slides/slide1.xml'])
    expect(elements(slide, 'srgbClr')[0].getAttribute('val')).toBe('FFFFFF')
    expect(elements(slide, 'timing')).toHaveLength(0)
  })

  it.each([[1080, 400], [1080, 1080], [1080, 12000]])('centers and contains %s × %s without distorting', (width, height) => {
    const placement = slidePlacement(width, height)
    expect(placement.x).toBeGreaterThanOrEqual(0)
    expect(placement.y).toBeGreaterThanOrEqual(0)
    expect(placement.x * 2 + placement.w).toBeCloseTo(10)
    expect(placement.y * 2 + placement.h).toBeCloseTo(5.625)
    expect(placement.w / placement.h).toBeCloseTo(width / height)
  })

  it('continues past render failures without blank slides and never emits empty decks', async () => {
    const render = vi.fn().mockRejectedValueOnce(new Error('Missing photo')).mockResolvedValueOnce(answeredImage)
    const mixed = await generateBatchPptx(questions, render, signal(), vi.fn(), 'light')
    expect(mixed.failures).toEqual([{ question, message: 'Missing photo' }])
    const files = await archive(mixed.blob!)
    expect(files['ppt/slides/slide2.xml']).toBeUndefined()
    expect(elements(xml(files['ppt/slides/slide1.xml']), 'timing')).toHaveLength(1)
    const failed = await generateBatchPptx(questions, async () => { throw new Error('Failure') }, signal(), vi.fn(), 'light')
    expect(failed.blob).toBeNull()
    const invalid = await generateBatchPptx([question], async () => ({ ...answeredImage, answerTop: 0 }), signal(), vi.fn(), 'light')
    expect(invalid.blob).toBeNull()
    expect(invalid.failures[0].message).toContain('invalid layout')
  })

  it('packages completed slides after cancellation and skips interrupted/pending slides', async () => {
    const controller = new AbortController()
    const render = vi.fn(async () => answeredImage)
    const result = await generateBatchPptx(questions, render, controller.signal, () => controller.abort(), 'light')
    expect(result.cancelled).toBe(true)
    expect(result.completed).toBe(1)
    expect(render).toHaveBeenCalledOnce()
    expect(result.blob).not.toBeNull()
    const before = await generateBatchPptx(questions, render, controller.signal, vi.fn(), 'light')
    expect(before.blob).toBeNull()
    expect(before.completed).toBe(0)
  })

  it('surfaces final packaging errors instead of counting them as failed questions', async () => {
    const { default: PptxGenJS } = await import('pptxgenjs')
    vi.spyOn(PptxGenJS.prototype, 'write').mockRejectedValueOnce(new Error('Package full'))
    await expect(generateBatchPptx([question], async () => staticImage, signal(), vi.fn(), 'light'))
      .rejects.toThrow('Package full')
  })

  it('rejects missing, malformed, ambiguous or already animated slide targets', async () => {
    expect(() => addAnswerAnimations(zipSync({}), [1])).toThrow('missing')
    const patch = (text: string) => addAnswerAnimations(zipSync({ 'ppt/slides/slide1.xml': strToU8(text) }), [1])
    expect(() => patch('<broken>')).toThrow('invalid')
    const result = await generateBatchPptx([question], async () => staticImage, signal(), vi.fn(), 'light')
    const files = await archive(result.blob!)
    expect(() => addAnswerAnimations(zipSync(files), [1])).toThrow('unique answer')
    const text = strFromU8(files['ppt/slides/slide1.xml']).replace('calder-question', 'calder-answer-reveal')
    const doc = xml(strToU8(text))
    const picture = elements(doc, 'pic')[0]
    picture.parentElement!.append(picture.cloneNode(true))
    expect(() => patch(new XMLSerializer().serializeToString(doc))).toThrow('unique answer')
    const animated = await generateBatchPptx([question], async () => answeredImage, signal(), vi.fn(), 'light')
    const animatedFiles = await archive(animated.blob!)
    expect(() => patch(strFromU8(animatedFiles['ppt/slides/slide1.xml']))).toThrow('unexpected animation')
  })
})

describe('slide image preparation', () => {
  it('passes through unanswered images without allocating a bitmap', async () => {
    vi.mocked(renderExchangePng).mockImplementation(async (_node, _signal, onLayout) => {
      onLayout?.({ width: 1, height: 1, answerTop: null })
      return new Blob(['image'], { type: 'image/png' })
    })
    const bitmap = vi.fn()
    vi.stubGlobal('createImageBitmap', bitmap)
    const image = await renderExchangeSlide(document.createElement('div'), signal())
    expect(image.answers).toBeNull()
    expect(image.question).toMatch(/^data:image\/png;base64,/)
    expect(bitmap).not.toHaveBeenCalled()
  })

  it('splits exactly at the measured boundary, preserves scale, and releases canvases/bitmap', async () => {
    vi.mocked(renderExchangePng).mockImplementation(async (_node, _signal, onLayout) => {
      onLayout?.({ width: 1080, height: 1000, answerTop: 300 })
      return new Blob(['image'], { type: 'image/png' })
    })
    const bitmap = { width: 1080, height: 1000, close: vi.fn() }
    vi.stubGlobal('createImageBitmap', vi.fn(async () => bitmap))
    const draw = vi.fn<CanvasRenderingContext2D['drawImage']>()
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext')
    Object.defineProperty(HTMLCanvasElement.prototype, 'getContext', { value: () => ({ drawImage: draw }), configurable: true })
    const canvases: HTMLCanvasElement[] = []
    vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation(function (this: HTMLCanvasElement, callback) {
      canvases.push(this)
      callback(new Blob(['region'], { type: 'image/png' }))
    })
    const result = await renderExchangeSlide(document.createElement('div'), signal())
    expect(draw.mock.calls.map(call => call.slice(1))).toEqual([
      [0, 0, 1080, 300, 0, 0, 1080, 300],
      [0, 300, 1080, 700, 0, 0, 1080, 700],
    ])
    expect(result.answerTop).toBe(300)
    expect(result.answers).not.toBeNull()
    expect(bitmap.close).toHaveBeenCalledOnce()
    expect(canvases.every(canvas => canvas.width === 0 && canvas.height === 0)).toBe(true)
  })

  it('releases the bitmap on cancellation during decoding or a dimension mismatch', async () => {
    vi.mocked(renderExchangePng).mockImplementation(async (_node, _signal, onLayout) => {
      onLayout?.({ width: 1080, height: 1000, answerTop: 300 })
      return new Blob(['image'], { type: 'image/png' })
    })
    const bitmap = { width: 100, height: 100, close: vi.fn() }
    vi.stubGlobal('createImageBitmap', vi.fn(async () => bitmap))
    await expect(renderExchangeSlide(document.createElement('div'), signal())).rejects.toThrow('dimensions')
    expect(bitmap.close).toHaveBeenCalledOnce()
    const controller = new AbortController()
    vi.stubGlobal('createImageBitmap', vi.fn(async () => { controller.abort(); return bitmap }))
    await expect(renderExchangeSlide(document.createElement('div'), controller.signal)).rejects.toThrow()
    expect(bitmap.close).toHaveBeenCalledTimes(2)
  })
})
