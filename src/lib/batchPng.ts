import type { CleanupEntry } from './api'
import { pngFilename } from './png'
import { createPngZip } from './pngZip'

export interface BatchFailure {
  question: CleanupEntry
  message: string
}

export interface BatchProgress {
  completed: number
  succeeded: number
  failures: BatchFailure[]
}

export interface BatchResult extends BatchProgress {
  blob: Blob | null
  cancelled: boolean
}

export async function generateBatch<T>(
  questions: CleanupEntry[],
  prepare: (question: CleanupEntry, signal: AbortSignal) => Promise<T>,
  signal: AbortSignal,
  onProgress: (progress: BatchProgress) => void,
  add: (value: T, question: CleanupEntry, index: number) => void,
  finish: () => Promise<Blob>,
): Promise<BatchResult> {
  const progress: BatchProgress = { completed: 0, succeeded: 0, failures: [] }
  for (const [index, question] of questions.entries()) {
    if (signal.aborted) break
    let value: T
    try {
      value = await prepare(question, signal)
      if (signal.aborted) break
    } catch (reason) {
      if (signal.aborted) break
      progress.failures.push({
        question, message: reason instanceof Error ? reason.message : 'Image rendering failed. Please retry.',
      })
      progress.completed += 1
      onProgress({ ...progress, failures: [...progress.failures] })
      continue
    }
    add(value, question, index)
    progress.completed += 1
    progress.succeeded += 1
    onProgress({ ...progress, failures: [...progress.failures] })
  }
  const blob = progress.succeeded ? await finish() : null
  return { ...progress, blob, cancelled: signal.aborted }
}

export async function generateBatchPng(
  questions: CleanupEntry[],
  render: (question: CleanupEntry, signal: AbortSignal) => Promise<Blob>,
  signal: AbortSignal,
  onProgress: (progress: BatchProgress) => void,
): Promise<BatchResult> {
  const zip = createPngZip()
  try {
    return await generateBatch(questions, async (question, currentSignal) => {
      const blob = await render(question, currentSignal)
      currentSignal.throwIfAborted()
      return new Uint8Array(await blob.arrayBuffer())
    }, signal, onProgress, (bytes, question, index) => {
      // The ordinal prevents collisions between IDs shortened by the single-PNG filename helper.
      zip.add(`${String(index + 1).padStart(4, '0')}-${pngFilename(question.day, question.id)}`, bytes)
    }, async () => zip.finish())
  } finally {
    zip.dispose()
  }
}
