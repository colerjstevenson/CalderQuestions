import { Zip, ZipPassThrough } from 'fflate'

export function createPngZip() {
  const chunks: Uint8Array<ArrayBuffer>[] = []
  let archiveError: Error | null = null
  let finalized = false
  const zip = new Zip((error, data, final) => {
    if (error) archiveError = error
    else chunks.push(data.slice())
    if (final) finalized = true
  })
  return {
    add(filename: string, bytes: Uint8Array) {
      const file = new ZipPassThrough(filename)
      zip.add(file)
      file.push(bytes, true)
      if (archiveError) throw archiveError
    },
    finish() {
      zip.end()
      if (archiveError) throw archiveError
      if (!finalized) throw new Error('The ZIP could not be finalized. Please try a smaller export.')
      return new Blob(chunks, { type: 'application/zip' })
    },
    dispose() { zip.terminate(); chunks.length = 0 },
  }
}
