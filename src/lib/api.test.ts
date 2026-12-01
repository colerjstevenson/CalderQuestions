import { afterEach, expect, it, vi } from 'vitest'
import { ApiError, getQuestions, getSession, saveQuestion, uploadCleanup } from './api'

afterEach(() => vi.unstubAllGlobals())

it('rejects malformed successful responses rather than appearing signed out', async () => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('{}')))
  await expect(getSession()).rejects.toThrow('invalid session response')
})

it('rejects malformed question records', async () => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('{"questions":[{"id":1}]}')))
  await expect(getQuestions()).rejects.toThrow('invalid question response')
})

it('surfaces non-JSON server errors', async () => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('failure', { status: 500 })))
  await expect(getSession()).rejects.toBeInstanceOf(ApiError)
})

function uploadTransport(status: number, responseText: string) {
  const sent: { body?: FormData; csrf?: string; url?: string; credentials?: boolean } = {}
  class UploadRequest {
    status = status
    responseText = responseText
    withCredentials = false
    upload: { onprogress?: (event: { lengthComputable: boolean; loaded: number; total: number }) => void } = {}
    onload?: () => void
    onerror?: () => void
    open(_method: string, url: string) { sent.url = url }
    setRequestHeader(name: string, value: string) {
      if (name === 'X-CSRFToken') sent.csrf = value
    }
    send(body: FormData) {
      sent.body = body
      sent.credentials = this.withCredentials
      this.upload.onprogress?.({ lengthComputable: true, loaded: 1, total: 2 })
      if (status === 0) this.onerror?.()
      else this.onload?.()
    }
  }
  vi.stubGlobal('XMLHttpRequest', UploadRequest)
  return sent
}

it('sends multipart uploads with revision, CSRF, credentials, and progress', async () => {
  const state = {
    revision: 4, timezone: 'UTC', start: '', end: '', missingDays: [], exports: [],
    duplicateQuestionCount: 0, multipleDays: {}, entries: [], messages: [], attachments: [], tags: [],
  }
  const sent = uploadTransport(200, JSON.stringify(state))
  const progress = vi.fn()
  await expect(uploadCleanup(3, 'csrf', [new File(['bytes'], 'test.txt')], 'entry1', progress))
    .resolves.toEqual(expect.objectContaining({ revision: 4 }))
  expect(sent.url).toBe('/api/cleanup/upload/')
  expect(sent.csrf).toBe('csrf')
  expect(sent.credentials).toBe(true)
  expect(sent.body?.get('revision')).toBe('3')
  expect(sent.body?.get('entry')).toBe('entry1')
  expect(sent.body?.getAll('files')).toHaveLength(1)
  expect(progress).toHaveBeenCalledWith(50)
})

it('reports server upload errors and rejects malformed successes', async () => {
  uploadTransport(409, '{"error":"Reload before uploading."}')
  await expect(uploadCleanup(3, 'csrf', [], '', vi.fn())).rejects.toThrow('Reload before uploading.')
  uploadTransport(413, '<html>Too large</html>')
  await expect(uploadCleanup(3, 'csrf', [], '', vi.fn())).rejects.toThrow('server limits')
  uploadTransport(200, '{}')
  await expect(uploadCleanup(3, 'csrf', [], '', vi.fn())).rejects.toThrow('Invalid cleanup workspace')
  uploadTransport(0, '')
  await expect(uploadCleanup(3, 'csrf', [], '', vi.fn())).rejects.toThrow('connection lost')
})

it('sends an atomic detail draft and files with CSRF and rejects stale/uncertain saves', async () => {
  const changes = {
    id: 'q1', revision: 3, entries: [], newAnswers: [], attachments: [{ id: 'file1', entry: '' }],
    uploads: ['q1'], favorite: true, tags: [{ name: 'New tag' }],
  }
  const sent = uploadTransport(409, '{"error":"Workspace changed. Reload."}')
  await expect(saveQuestion(changes, 'csrf', [new File(['bytes'], 'test.txt')], vi.fn()))
    .rejects.toThrow('Workspace changed')
  expect(sent.url).toBe('/api/cleanup/question-save/')
  expect(sent.csrf).toBe('csrf')
  expect(sent.credentials).toBe(true)
  expect(JSON.parse(String(sent.body?.get('changes')))).toEqual(changes)
  expect(sent.body?.getAll('files')).toHaveLength(1)
  uploadTransport(0, '')
  await expect(saveQuestion(changes, 'csrf', [], vi.fn())).rejects.toThrow('Reload to check whether changes were saved')
})
