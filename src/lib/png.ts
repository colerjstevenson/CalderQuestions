import { toBlob } from 'html-to-image'
import type { CleanupEntry } from './api'
import type { PngTheme } from '../MessageBubbles'

export interface PngSettings {
  theme: PngTheme
  includeAnswers: boolean
  timestamps: boolean
  includeAttachments: boolean
}

export const defaultPngSettings: PngSettings = {
  theme: 'light', includeAnswers: true, timestamps: true, includeAttachments: true,
}

export const PNG_WIDTH = 1080
export const PNG_MAX_HEIGHT = 12000

export function exchangeEntries(question: CleanupEntry, entries: CleanupEntry[], includeAnswers: boolean) {
  return [question, ...(includeAnswers ? entries.filter(entry =>
    entry.kind === 'answer' && entry.parent === question.id && !entry.excluded)
    .sort((a, b) => Date.parse(a.sentAt) - Date.parse(b.sentAt) || a.id.localeCompare(b.id)) : [])]
}

export function validatePngSize(width: number, height: number) {
  if (width !== PNG_WIDTH || !Number.isSafeInteger(height) || height <= 0) {
    throw new Error('The export layout could not be measured. Close the preview and try again.')
  }
  if (height > PNG_MAX_HEIGHT) {
    throw new Error('This exchange is too tall for a safe PNG export (maximum 12,000 pixels). Try turning off attachments or answers. No partial image was created.')
  }
}

function dataUrl(blob: Blob, signal: AbortSignal): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    const abort = () => reader.abort()
    reader.onload = () => {
      signal.removeEventListener('abort', abort)
      if (typeof reader.result === 'string') resolve(reader.result)
      else reject(new Error('An attachment could not be prepared for export.'))
    }
    reader.onerror = reader.onabort = () => {
      signal.removeEventListener('abort', abort)
      reject(new Error('An attachment could not be read for export.'))
    }
    signal.addEventListener('abort', abort, { once: true })
    reader.readAsDataURL(blob)
  })
}

export interface ExchangeLayout {
  width: number
  height: number
  answerTop: number | null
}

export async function renderExchangePng(
  node: HTMLElement, signal: AbortSignal, onLayout?: (layout: ExchangeLayout) => void,
): Promise<Blob> {
  const controller = new AbortController()
  const abort = () => controller.abort()
  signal.addEventListener('abort', abort, { once: true })
  if (signal.aborted) controller.abort()
  const timeout = setTimeout(abort, 45000)
  const clone = node.cloneNode(true)
  if (!(clone instanceof HTMLElement)) throw new Error('The export layout is unavailable.')
  const host = document.createElement('div')
  host.className = 'png-render-source'
  host.append(clone)
  document.body.append(host)
  const cancelled = new Promise<never>((_resolve, reject) => {
    const fail = () => reject(new Error('PNG rendering was interrupted or timed out. Try again, or turn off attachments for a smaller export.'))
    controller.signal.addEventListener('abort', fail, { once: true })
    if (controller.signal.aborted) fail()
  })
  try {
    return await Promise.race([cancelled, (async () => {
      await document.fonts.ready
      // Fetch explicitly: the renderer otherwise replaces failed images with empty data.
      for (const image of clone.querySelectorAll('img')) {
        const url = new URL(image.src, location.href)
        if (url.origin !== location.origin || !url.pathname.startsWith('/api/cleanup/attachments/')) {
          throw new Error('An image does not have a private local attachment URL.')
        }
        const response = await fetch(url, { credentials: 'same-origin', signal: controller.signal })
        if (!response.ok) throw new Error(`Could not load "${image.alt}" (${response.status}). Check your sign-in and attachment, or turn off attachments.`)
        const blob = await response.blob()
        if (!/^image\/(png|jpeg|gif|webp)$/i.test(blob.type)) {
          throw new Error(`"${image.alt}" is not a supported image. Turn off attachments or correct the file in Cleanup.`)
        }
        image.src = await dataUrl(blob, controller.signal)
        try { await image.decode() }
        catch { throw new Error(`Could not decode "${image.alt}". Turn off attachments or correct the file in Cleanup.`) }
      }
      controller.signal.throwIfAborted()
      const height = Math.ceil(clone.getBoundingClientRect().height)
      validatePngSize(Math.round(clone.getBoundingClientRect().width), height)
      if (onLayout) {
        const answer = clone.querySelector<HTMLElement>('.exchange-answer')
        const answerTop = answer ? Math.floor(answer.getBoundingClientRect().top - clone.getBoundingClientRect().top) : null
        if (answerTop !== null && (answerTop <= 0 || answerTop >= height)) {
          throw new Error('The answer layout could not be measured. Please try again.')
        }
        onLayout({ width: PNG_WIDTH, height, answerTop })
      }
      const blob = await toBlob(clone, {
        width: PNG_WIDTH, height, canvasWidth: PNG_WIDTH, canvasHeight: height,
        pixelRatio: 1, skipAutoScale: true, skipFonts: true,
        // All image bytes are embedded above; export must never contact another service.
      })
      if (!blob || blob.type !== 'image/png' || !blob.size) {
        throw new Error('The browser could not create a PNG. Try a smaller export or another browser.')
      }
      return blob
    })()])
  } finally {
    clearTimeout(timeout)
    signal.removeEventListener('abort', abort)
    controller.abort()
    host.remove()
  }
}

export function pngFilename(day: string, id: string) {
  return `calder-question-${day.replace(/[^0-9-]/g, '')}-${id.replace(/[^a-zA-Z0-9-]/g, '').slice(0, 8)}.png`
}
