import { unzipSync, ZipPassThrough } from 'fflate'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { CleanupEntry } from './api'
import { generateBatchPng } from './batchPng'

const question: CleanupEntry = {
  id: 'sameprefix-one', kind: 'question', parent: '', text: 'Question',
  sentAt: '2026-03-07T12:00:00Z', day: '2026-03-07', excluded: false, favorite: false, tags: [],
}
const questions = [question, { ...question, id: 'sameprefix-two' }]
const png = () => new Blob(['png-bytes'], { type: 'image/png' })

beforeEach(() => vi.stubGlobal('Blob', class extends Blob {
  arrayBuffer(): Promise<ArrayBuffer> {
    return new Promise((resolve, reject) => {
      const reader = new FileReader()
      reader.onload = () => resolve(reader.result as ArrayBuffer)
      reader.onerror = () => reject(reader.error)
      reader.readAsArrayBuffer(this)
    })
  }
}))
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks() })

describe('batch PNG archive', () => {
  it('creates a valid ZIP with exact bytes and unique names for colliding shortened IDs', async () => {
    let active = 0
    const render = vi.fn(async () => {
      expect(active++).toBe(0)
      await Promise.resolve()
      active--
      return png()
    })
    const progress = vi.fn()
    const result = await generateBatchPng(questions, render, new AbortController().signal, progress)
    expect(result.succeeded).toBe(2)
    expect(result.completed).toBe(2)
    expect(result.failures).toEqual([])
    expect(result.cancelled).toBe(false)
    expect(result.blob?.type).toBe('application/zip')
    const files = unzipSync(new Uint8Array(await result.blob!.arrayBuffer()))
    expect(Object.keys(files)).toEqual([
      '0001-calder-question-2026-03-07-samepref.png',
      '0002-calder-question-2026-03-07-samepref.png',
    ])
    for (const bytes of Object.values(files)) expect(new TextDecoder().decode(bytes)).toBe('png-bytes')
    expect(progress.mock.calls.map(([state]) => state.completed)).toEqual([1, 2])
  })

  it('continues past per-question failures and never supplies an empty success archive', async () => {
    const render = vi.fn().mockRejectedValueOnce(new Error('Missing photo')).mockResolvedValueOnce(png())
    const mixed = await generateBatchPng(questions, render, new AbortController().signal, vi.fn())
    expect(mixed.failures).toEqual([{ question, message: 'Missing photo' }])
    expect(mixed.succeeded).toBe(1)
    expect(Object.keys(unzipSync(new Uint8Array(await mixed.blob!.arrayBuffer())))).toHaveLength(1)
    const failed = await generateBatchPng(questions, async () => { throw new Error('Failure') },
      new AbortController().signal, vi.fn())
    expect(failed.blob).toBeNull()
    expect(failed.failures).toHaveLength(2)
  })

  it('finalizes completed successes on cancellation without counting an interrupted question as failed', async () => {
    const controller = new AbortController()
    const render = vi.fn(async () => png())
    const result = await generateBatchPng(questions, render, controller.signal, () => controller.abort())
    expect(render).toHaveBeenCalledOnce()
    expect(result.cancelled).toBe(true)
    expect(result.completed).toBe(1)
    expect(result.failures).toEqual([])
    expect(Object.keys(unzipSync(new Uint8Array(await result.blob!.arrayBuffer())))).toHaveLength(1)
    const beforeStart = await generateBatchPng(questions, render, controller.signal, vi.fn())
    expect(beforeStart.blob).toBeNull()
    expect(beforeStart.completed).toBe(0)
  })

  it('surfaces archive errors instead of treating them as individual render failures', async () => {
    vi.spyOn(ZipPassThrough.prototype, 'push').mockImplementation(() => { throw new Error('Archive full') })
    const render = vi.fn(async () => png())
    await expect(generateBatchPng(questions, render, new AbortController().signal, vi.fn()))
      .rejects.toThrow('Archive full')
    expect(render).toHaveBeenCalledOnce()
  })
})
