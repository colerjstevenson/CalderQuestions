import { afterEach, expect, it, vi } from 'vitest'
import { ApiError, getQuestions, getSession } from './api'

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
