import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate'
import type { CleanupEntry } from './api'
import { generateBatch } from './batchPng'
import type { BatchProgress } from './batchPng'
import { renderExchangePng } from './png'
import type { ExchangeLayout } from './png'
import type { PngTheme } from '../MessageBubbles'

export const PPTX_MIME = 'application/vnd.openxmlformats-officedocument.presentationml.presentation'
const ANSWER_NAME = 'calder-answer-reveal'
const PML = 'http://schemas.openxmlformats.org/presentationml/2006/main'

export interface SlideImage extends ExchangeLayout {
  question: string
  answers: string | null
}

function encodeBlob(blob: Blob, signal: AbortSignal): Promise<string> {
  return new Promise((resolve, reject) => {
    signal.throwIfAborted()
    const reader = new FileReader()
    const abort = () => reader.abort()
    const done = () => signal.removeEventListener('abort', abort)
    reader.onload = () => {
      done()
      if (typeof reader.result === 'string') resolve(reader.result)
      else reject(new Error('The slide image could not be encoded.'))
    }
    reader.onerror = reader.onabort = () => { done(); reject(new Error('Slide image preparation was interrupted or failed.')) }
    signal.addEventListener('abort', abort, { once: true })
    reader.readAsDataURL(blob)
  })
}

export async function renderExchangeSlide(node: HTMLElement, signal: AbortSignal): Promise<SlideImage> {
  let layout: ExchangeLayout | undefined
  const blob = await renderExchangePng(node, signal, value => { layout = value })
  signal.throwIfAborted()
  if (!layout) throw new Error('The slide layout could not be measured.')
  if (layout.answerTop === null) {
    return { ...layout, question: await encodeBlob(blob, signal), answers: null }
  }
  const bitmap = await createImageBitmap(blob)
  try {
    signal.throwIfAborted()
    if (bitmap.width !== layout.width || bitmap.height !== layout.height) {
      throw new Error('The slide image dimensions do not match its layout.')
    }
    const region = async (top: number, height: number) => {
      const canvas = document.createElement('canvas')
      canvas.width = bitmap.width
      canvas.height = height
      try {
        const context = canvas.getContext('2d')
        if (!context) throw new Error('The browser could not prepare the slide images.')
        context.drawImage(bitmap, 0, top, bitmap.width, height, 0, 0, bitmap.width, height)
        const part = await new Promise<Blob>((resolve, reject) => canvas.toBlob(
          value => value ? resolve(value) : reject(new Error('The slide image could not be created.')), 'image/png',
        ))
        return await encodeBlob(part, signal)
      } finally {
        canvas.width = 0
        canvas.height = 0
      }
    }
    const question = await region(0, layout.answerTop)
    const answers = await region(layout.answerTop, layout.height - layout.answerTop)
    return { ...layout, question, answers }
  } finally {
    bitmap.close()
  }
}

export function slidePlacement(width: number, height: number) {
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
    throw new Error('The slide image has invalid dimensions.')
  }
  const scale = Math.min(10 / width, 5.625 / height)
  return { x: (10 - width * scale) / 2, y: (5.625 - height * scale) / 2, w: width * scale, h: height * scale, scale }
}

export function addAnswerAnimations(bytes: Uint8Array, answeredSlides: number[]): Blob {
  const files = unzipSync(bytes)
  for (const slide of answeredSlides) {
    const path = `ppt/slides/slide${slide}.xml`
    if (!files[path]) throw new Error(`PowerPoint slide ${slide} is missing.`)
    const xml = new DOMParser().parseFromString(strFromU8(files[path]), 'application/xml')
    if (xml.querySelector('parsererror') || xml.documentElement.namespaceURI !== PML || xml.documentElement.localName !== 'sld'
      || xml.getElementsByTagNameNS(PML, 'timing').length) {
      throw new Error(`PowerPoint slide ${slide} has an invalid or unexpected animation layout.`)
    }
    const targets = Array.from(xml.getElementsByTagNameNS(PML, 'pic')).flatMap(picture =>
      Array.from(picture.getElementsByTagNameNS(PML, 'cNvPr')).filter(props => props.getAttribute('name') === ANSWER_NAME))
    const id = targets[0]?.getAttribute('id')
    if (targets.length !== 1 || !id || !/^[1-9]\d*$/.test(id)
      || Array.from(xml.getElementsByTagNameNS(PML, 'cNvPr')).filter(props => props.getAttribute('id') === id).length !== 1) {
      throw new Error(`PowerPoint slide ${slide} has no unique answer image.`)
    }
    // PowerPoint entrance timing: hidden until the main sequence receives its first click.
    const timing = new DOMParser().parseFromString(`<p:timing xmlns:p="${PML}">
      <p:tnLst><p:par><p:cTn id="1" dur="indefinite" restart="never" nodeType="tmRoot"><p:childTnLst>
        <p:seq concurrent="1" nextAc="seek"><p:cTn id="2" dur="indefinite" nodeType="mainSeq"><p:childTnLst>
          <p:par><p:cTn id="3" fill="hold"><p:stCondLst><p:cond delay="indefinite"/></p:stCondLst><p:childTnLst>
            <p:par><p:cTn id="4" fill="hold"><p:stCondLst><p:cond delay="0"/></p:stCondLst><p:childTnLst>
              <p:par><p:cTn id="5" presetID="1" presetClass="entr" presetSubtype="0" fill="hold" nodeType="clickEffect">
                <p:stCondLst><p:cond delay="0"/></p:stCondLst><p:childTnLst>
                  <p:set><p:cBhvr><p:cTn id="6" dur="1" fill="hold"><p:stCondLst><p:cond delay="0"/></p:stCondLst></p:cTn>
                    <p:tgtEl><p:spTgt spid="${id}"/></p:tgtEl><p:attrNameLst><p:attrName>style.visibility</p:attrName></p:attrNameLst>
                  </p:cBhvr><p:to><p:strVal val="visible"/></p:to></p:set>
                </p:childTnLst>
              </p:cTn></p:par>
            </p:childTnLst></p:cTn></p:par>
          </p:childTnLst></p:cTn></p:par>
        </p:childTnLst></p:cTn>
          <p:prevCondLst><p:cond evt="onPrev" delay="0"><p:tgtEl><p:sldTgt/></p:tgtEl></p:cond></p:prevCondLst>
          <p:nextCondLst><p:cond evt="onNext" delay="0"><p:tgtEl><p:sldTgt/></p:tgtEl></p:cond></p:nextCondLst>
        </p:seq>
      </p:childTnLst></p:cTn></p:par></p:tnLst>
      <p:bldLst><p:bldP spid="${id}" grpId="0"/></p:bldLst>
    </p:timing>`, 'application/xml')
    const extension = Array.from(xml.documentElement.children).find(child => child.namespaceURI === PML && child.localName === 'extLst')
    xml.documentElement.insertBefore(xml.importNode(timing.documentElement, true), extension || null)
    files[path] = strToU8(new XMLSerializer().serializeToString(xml))
  }
  return new Blob([zipSync(files, { level: 0 })], { type: PPTX_MIME })
}

export async function generateBatchPptx(
  questions: CleanupEntry[],
  render: (question: CleanupEntry, signal: AbortSignal) => Promise<SlideImage>,
  signal: AbortSignal,
  onProgress: (progress: BatchProgress) => void,
  theme: PngTheme,
) {
  const { default: PptxGenJS } = await import('pptxgenjs')
  const pptx = new PptxGenJS()
  pptx.layout = 'LAYOUT_16x9'
  pptx.author = 'Calder Questions'
  pptx.title = 'Calder Questions'
  const answeredSlides: number[] = []
  let count = 0
  return generateBatch(questions, async (question, currentSignal) => {
    const image = await render(question, currentSignal)
    slidePlacement(image.width, image.height)
    if (image.answerTop !== null && (!Number.isInteger(image.answerTop)
      || image.answerTop <= 0 || image.answerTop >= image.height || !image.answers)
      || image.answerTop === null && image.answers !== null) {
      throw new Error('The slide answer image has an invalid layout.')
    }
    return image
  }, signal, onProgress, (image, question) => {
    const slide = pptx.addSlide()
    count++
    slide.background = { color: theme === 'dark' ? '111111' : 'FFFFFF' }
    const { x, y, w, h, scale } = slidePlacement(image.width, image.height)
    slide.addImage({
      data: image.question, x, y, w, h: image.answerTop === null ? h : image.answerTop * scale,
      objectName: 'calder-question', altText: question.text || 'Attachment-only question',
    })
    if (image.answers && image.answerTop !== null) {
      slide.addImage({
        data: image.answers, x, y: y + image.answerTop * scale, w, h: (image.height - image.answerTop) * scale,
        objectName: ANSWER_NAME, altText: 'Answers (revealed on click)',
      })
      answeredSlides.push(count)
    }
  }, async () => {
    const output = await pptx.write({ outputType: 'arraybuffer' })
    if (!(output instanceof ArrayBuffer)) throw new Error('PowerPoint packaging returned an invalid file.')
    return addAnswerAnimations(new Uint8Array(output), answeredSlides)
  })
}
