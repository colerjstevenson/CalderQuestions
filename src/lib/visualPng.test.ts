import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { toBlob } from 'html-to-image'
import { renderVisualPng, snapshotVisual, validateVisualSize } from './visualPng'

vi.mock('html-to-image', () => ({ toBlob: vi.fn() }))
const bounds = (width = 1440, height = 800) => ({
  width, height, x: 0, y: 0, top: 0, left: 0, right: width, bottom: height, toJSON: () => ({}),
})
beforeEach(() => {
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue(bounds())
  Object.defineProperty(document, 'fonts', { configurable: true, value: { ready: Promise.resolve() } })
  vi.mocked(toBlob).mockResolvedValue(new Blob(['png'], { type: 'image/png' }))
})
afterEach(() => { vi.restoreAllMocks(); vi.clearAllMocks() })

describe('visual PNG rendering', () => {
  it('snapshots only the region, omits controls, removes IDs/links and resets only the cloned network viewport', () => {
    const region = document.createElement('section')
    region.innerHTML = `<h3 data-visual-omit>Duplicate title</h3><button data-visual-omit>Export</button>
      <p>Legend</p><svg><g data-visual-viewport transform="scale(5)">
      <line class="map-edge active"/><a id="question" href="#question" tabindex="0" class="map-question selected">
      <circle class="map-dot" r="7"/></a><text data-visual-label="Complete long tag name">Complete...</text></g></svg>`
    const snapshot = snapshotVisual(region, 'Network', 'Search: test', 'network')
    expect(snapshot.textContent).toContain('NetworkSearch: test')
    expect(snapshot.textContent).toContain('Complete long tag name')
    expect(snapshot.textContent).not.toContain('Duplicate title')
    expect(snapshot.querySelector('button, [id], [href], [tabindex], .active')).toBeNull()
    expect(snapshot.querySelector('.selected')).not.toBeNull()
    expect(snapshot.querySelector('.map-dot')?.getAttribute('r')).toBe('4.5')
    expect(snapshot.querySelector('[data-visual-viewport]')?.getAttribute('transform')).toBeNull()
    expect(region.querySelector('[data-visual-viewport]')?.getAttribute('transform')).toBe('scale(5)')
  })

  it('enforces side and pixel budgets exactly, including invalid sizes', () => {
    expect(() => validateVisualSize(12000, 2000)).not.toThrow()
    expect(() => validateVisualSize(2000, 12000)).not.toThrow()
    expect(() => validateVisualSize(12001, 1)).toThrow('too large')
    expect(() => validateVisualSize(1, 12001)).toThrow('too large')
    expect(() => validateVisualSize(6000, 4001)).toThrow('24 million')
    for (const value of [0, -1, 1.5, NaN, Infinity]) {
      expect(() => validateVisualSize(value, 800)).toThrow('measured')
      expect(() => validateVisualSize(1440, value)).toThrow('measured')
    }
  })

  it('renders widescreen calendars at exactly 1920 by 1080 without changing other layouts', async () => {
    vi.mocked(HTMLElement.prototype.getBoundingClientRect).mockImplementation(function (this: HTMLElement) {
      return bounds(Number.parseInt(this.style.width) || 1440, Number.parseInt(this.style.height) || 800)
    })
    vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockImplementation(function (this: HTMLElement) {
      return Number.parseInt(this.style.width) || 1440
    })
    vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(function (this: HTMLElement) {
      return Number.parseInt(this.style.height) || 800
    })
    const region = document.createElement('section')
    region.innerHTML = '<div class="stats-calendar"><section class="stats-month">February</section></div>'
    const snapshot = snapshotVisual(region, 'Calendar 2024', 'UTC', 'calendar', 'widescreen')
    await renderVisualPng(snapshot, 'dark', new AbortController().signal)
    expect(toBlob).toHaveBeenCalledWith(expect.any(HTMLElement), expect.objectContaining({
      width: 1920, height: 1080, canvasWidth: 1920, canvasHeight: 1080,
    }))
    expect(snapshot.style.height).toBe('')
    vi.mocked(HTMLElement.prototype.getBoundingClientRect).mockReturnValue(bounds(1920.0001220703125, 1080.0001220703125))
    await renderVisualPng(snapshot, 'light', new AbortController().signal)
    expect(vi.mocked(toBlob).mock.calls[1][1]).toEqual(expect.objectContaining({
      width: 1920, height: 1080, canvasWidth: 1920, canvasHeight: 1080,
    }))
    expect(snapshotVisual(region, 'Calendar', '', 'calendar').dataset.calendarLayout).toBeUndefined()
    expect(snapshotVisual(region, 'Chart', '', 'chart', 'widescreen').dataset.calendarLayout).toBeUndefined()
    Object.defineProperty(HTMLElement.prototype, 'scrollHeight', { configurable: true, get: () => 1082 })
    try {
      await expect(renderVisualPng(snapshot, 'light', new AbortController().signal)).rejects.toThrow('clip')
      expect(toBlob).toHaveBeenCalledTimes(2)
    } finally { Reflect.deleteProperty(HTMLElement.prototype, 'scrollHeight') }
    expect(document.querySelector('.visual-render-host')).toBeNull()
  })

  it('renders the entire export layout, applies explicit theme, and cleans temporary nodes', async () => {
    const snapshot = snapshotVisual(document.createElement('div'), 'Calendar 2024', 'UTC', 'calendar')
    const blob = await renderVisualPng(snapshot, 'dark', new AbortController().signal)
    expect(blob.type).toBe('image/png')
    expect(toBlob).toHaveBeenCalledWith(expect.any(HTMLElement), expect.objectContaining({
      width: 1440, height: 800, pixelRatio: 1, skipAutoScale: true, skipFonts: true,
    }))
    const rendered = vi.mocked(toBlob).mock.calls[0][0]
    expect(rendered.dataset.background).toBe('dark')
    expect(snapshot.dataset.background).toBeUndefined()
    expect(document.querySelector('.visual-render-host')).toBeNull()
  })

  it('inlines SVG descendant colors, opacity and fonts instead of producing black default shapes', async () => {
    const region = document.createElement('div')
    region.innerHTML = `<svg><rect style="fill: rgb(67, 132, 231); fill-opacity: 0.18"/>
      <text style="fill: rgb(23, 35, 56); font-size: 13px">Label</text>
      <line style="stroke: rgb(82, 97, 121); stroke-dasharray: 4 5; opacity: 0.14"/></svg>`
    await renderVisualPng(snapshotVisual(region, 'Chart', '', 'chart'), 'light', new AbortController().signal)
    const rendered = vi.mocked(toBlob).mock.calls[0][0]
    expect(rendered.querySelector('rect')?.style.fill).toBe('rgb(67, 132, 231)')
    expect(rendered.querySelector('rect')?.style.fillOpacity).toBe('0.18')
    expect(rendered.querySelector('text')?.style.fontSize).toBe('13px')
    expect(rendered.querySelector('line')?.style.strokeDasharray).toBe('4 5')
    expect(rendered.querySelector('line')?.style.opacity).toBe('0.14')
  })

  it('fits actual network label bounds without retaining live pan/zoom', async () => {
    const region = document.createElement('div')
    region.innerHTML = '<svg class="map-network"><g data-visual-viewport transform="scale(6)"><circle r="5"/></g></svg>'
    const getBBox = vi.fn(() => ({ x: -300, y: -100, width: 900, height: 600 }))
    Object.defineProperty(SVGElement.prototype, 'getBBox', { configurable: true, value: getBBox })
    try {
      await renderVisualPng(snapshotVisual(region, 'Network', '', 'network'), 'light', new AbortController().signal)
      const svg = vi.mocked(toBlob).mock.calls[0][0].querySelector('svg')
      expect(svg?.getAttribute('viewBox')).toBe('-340 -140 980 680')
      expect(svg?.querySelector('g')?.hasAttribute('transform')).toBe(false)
    } finally { Reflect.deleteProperty(SVGElement.prototype, 'getBBox') }
  })

  it('expands wide matrices and rejects overflow or invalid/empty PNG output', async () => {
    const region = document.createElement('div')
    region.innerHTML = '<div class="map-matrix"><table><tbody><tr><td>Last column</td></tr></tbody></table></div>'
    vi.mocked(HTMLElement.prototype.getBoundingClientRect).mockImplementation(function (this: HTMLElement) {
      return bounds(this.tagName === 'TABLE' ? 2000 : Number.parseInt(this.style.width) || 1440)
    })
    await renderVisualPng(snapshotVisual(region, 'Matrix', '', 'matrix'), 'light', new AbortController().signal)
    expect(vi.mocked(toBlob).mock.calls[0][1]?.width).toBe(2128)
    for (const blob of [null, new Blob([], { type: 'image/png' }), new Blob(['jpeg'], { type: 'image/jpeg' })]) {
      vi.mocked(toBlob).mockResolvedValueOnce(blob)
      await expect(renderVisualPng(region, 'light', new AbortController().signal)).rejects.toThrow('could not create')
    }
    Object.defineProperty(HTMLElement.prototype, 'scrollWidth', { configurable: true, get: () => 5000 })
    try {
      await expect(renderVisualPng(region, 'light', new AbortController().signal)).rejects.toThrow('clip')
    } finally { Reflect.deleteProperty(HTMLElement.prototype, 'scrollWidth') }
    expect(document.querySelector('.visual-render-host')).toBeNull()
  })

  it('rejects unexpected media and cancellation before invoking the renderer', async () => {
    const region = document.createElement('div')
    region.innerHTML = '<img src="https://example.com/image.png">'
    await expect(renderVisualPng(region, 'light', new AbortController().signal)).rejects.toThrow('unexpected media')
    const controller = new AbortController()
    controller.abort()
    await expect(renderVisualPng(document.createElement('div'), 'light', controller.signal)).rejects.toThrow('interrupted')
    expect(toBlob).not.toHaveBeenCalled()
    expect(document.querySelector('.visual-render-host')).toBeNull()
  })

  it('cleans up on timeout even if fonts never finish loading', async () => {
    vi.useFakeTimers()
    Object.defineProperty(document, 'fonts', { configurable: true, value: { ready: new Promise(() => {}) } })
    try {
      const task = renderVisualPng(document.createElement('div'), 'light', new AbortController().signal)
      const rejected = expect(task).rejects.toThrow('timed out')
      await vi.advanceTimersByTimeAsync(45000)
      await rejected
      expect(document.querySelector('.visual-render-host')).toBeNull()
      expect(toBlob).not.toHaveBeenCalled()
    } finally { vi.useRealTimers() }
  })
})
