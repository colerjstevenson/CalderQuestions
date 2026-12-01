import { toBlob } from 'html-to-image'
import type { PngTheme } from '../MessageBubbles'

export const VISUAL_PNG_WIDTH = 1440
export const CALENDAR_SLIDE_WIDTH = 1920
export const CALENDAR_SLIDE_HEIGHT = 1080
export const VISUAL_PNG_MAX_SIDE = 12000
export const VISUAL_PNG_MAX_PIXELS = 24000000

export type VisualKind = 'chart' | 'cards' | 'table' | 'calendar' | 'network' | 'matrix' | 'groups'
export type CalendarLayout = 'standard' | 'widescreen'

const svgStyleProperties = [
  'fill', 'fill-opacity', 'stroke', 'stroke-width', 'stroke-opacity', 'stroke-dasharray',
  'stroke-linecap', 'stroke-linejoin', 'opacity', 'font-family', 'font-size', 'font-weight',
  'font-style', 'text-anchor', 'dominant-baseline', 'letter-spacing', 'paint-order',
]

export function snapshotVisual(source: HTMLElement, title: string, context: string, kind: VisualKind,
  calendarLayout: CalendarLayout = 'standard') {
  const clone = source.cloneNode(true)
  if (!(clone instanceof HTMLElement)) throw new Error('The visual layout is unavailable.')
  clone.querySelectorAll('[data-visual-omit]').forEach(element => element.remove())
  for (const element of [clone, ...clone.querySelectorAll('*')]) {
    element.removeAttribute('id')
    element.removeAttribute('aria-labelledby')
    element.removeAttribute('aria-controls')
    element.removeAttribute('tabindex')
    element.removeAttribute('href')
    element.removeAttribute('xlink:href')
  }
  clone.querySelectorAll('[data-visual-viewport]').forEach(element => element.removeAttribute('transform'))
  clone.querySelectorAll('.map-edge.active').forEach(element => element.classList.remove('active'))
  clone.querySelectorAll('.map-dot').forEach(element => element.setAttribute('r', '4.5'))
  clone.querySelectorAll('[data-visual-label]').forEach(element => {
    element.textContent = element.getAttribute('data-visual-label')
  })
  const root = document.createElement('div')
  root.className = `visual-image stats question-map cleanup visual-${kind}`
  if (kind === 'calendar' && calendarLayout === 'widescreen') root.dataset.calendarLayout = calendarLayout
  const heading = document.createElement('h2')
  heading.textContent = title
  const description = document.createElement('p')
  description.className = 'visual-context'
  description.textContent = context
  root.append(heading, description, clone)
  return root
}

export function validateVisualSize(width: number, height: number) {
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width <= 0 || height <= 0) {
    throw new Error('The visual layout could not be measured. Close the preview and try again.')
  }
  if (width > VISUAL_PNG_MAX_SIDE || height > VISUAL_PNG_MAX_SIDE || width * height > VISUAL_PNG_MAX_PIXELS) {
    throw new Error('This visual is too large for a safe PNG (maximum 12,000 pixels per side and 24 million pixels). Narrow the map filters or export a smaller data selection. No clipped image was created.')
  }
}

export async function renderVisualPng(snapshot: HTMLElement, theme: PngTheme, signal: AbortSignal) {
  const node = snapshot.cloneNode(true)
  if (!(node instanceof HTMLElement)) throw new Error('The visual layout is unavailable.')
  const controller = new AbortController()
  const abort = () => controller.abort()
  signal.addEventListener('abort', abort, { once: true })
  if (signal.aborted) abort()
  const timeout = setTimeout(abort, 45000)
  const host = document.createElement('div')
  host.className = 'visual-render-host'
  host.setAttribute('aria-hidden', 'true')
  node.dataset.background = theme
  host.append(node)
  document.body.append(host)
  const cancelled = new Promise<never>((_resolve, reject) => {
    const fail = () => reject(new Error('Visual PNG rendering was interrupted or timed out. Please try again with a smaller visual.'))
    controller.signal.addEventListener('abort', fail, { once: true })
    if (controller.signal.aborted) fail()
  })
  try {
    return await Promise.race([cancelled, (async () => {
      if (node.querySelector('img, image, video, audio, iframe, object, embed')) {
        throw new Error('This visual contains unexpected media. Only local charts and data layouts can be exported.')
      }
      await document.fonts.ready
      controller.signal.throwIfAborted()
      const network = node.querySelector<SVGSVGElement>('.map-network')
      const content = network?.querySelector<SVGGElement>('[data-visual-viewport]')
      if (network && content) {
        const bounds = content.getBBox()
        if (!bounds.width || !bounds.height) throw new Error('The network could not be measured. Please try again.')
        network.setAttribute('viewBox', `${bounds.x - 40} ${bounds.y - 40} ${bounds.width + 80} ${bounds.height + 80}`)
        const height = (VISUAL_PNG_WIDTH - 96) * (bounds.height + 80) / (bounds.width + 80)
        network.style.height = `${Math.ceil(height)}px`
      }
      // Matrices grow rather than clipping their horizontally scrolled columns.
      const tables = [...node.querySelectorAll<HTMLElement>('.map-matrix table')]
      const widescreenCalendar = node.classList.contains('visual-calendar') && node.dataset.calendarLayout === 'widescreen'
      const naturalWidth = widescreenCalendar ? CALENDAR_SLIDE_WIDTH
        : Math.max(VISUAL_PNG_WIDTH, ...tables.map(table => Math.ceil(table.getBoundingClientRect().width) + 128))
      node.style.width = `${naturalWidth}px`
      if (widescreenCalendar) node.style.height = `${CALENDAR_SLIDE_HEIGHT}px`
      // Layout dimensions avoid subpixel rounding errors from browser zoom.
      const width = widescreenCalendar ? node.offsetWidth : Math.ceil(node.getBoundingClientRect().width)
      const height = widescreenCalendar ? node.offsetHeight : Math.ceil(node.getBoundingClientRect().height)
      validateVisualSize(width, height)
      if (widescreenCalendar && (width !== CALENDAR_SLIDE_WIDTH || height !== CALENDAR_SLIDE_HEIGHT)) {
        throw new Error('The calendar could not be laid out at 1920 by 1080 pixels. Close export and try again.')
      }
      if (node.scrollWidth > width || node.scrollHeight > height + 1) {
        throw new Error('The export layout would clip content. Narrow the map filters and try again.')
      }
      // html-to-image deep-clones SVGs without inlining their descendants' CSS.
      for (const element of node.querySelectorAll<SVGElement>('svg, svg *')) {
        const style = getComputedStyle(element)
        for (const property of svgStyleProperties) element.style.setProperty(property, style.getPropertyValue(property))
      }
      const blob = await toBlob(node, {
        width, height, canvasWidth: width, canvasHeight: height, pixelRatio: 1,
        skipAutoScale: true, skipFonts: true,
      })
      controller.signal.throwIfAborted()
      if (!blob || blob.type !== 'image/png' || !blob.size) {
        throw new Error('The browser could not create a PNG. Try a smaller visual or another browser.')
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
