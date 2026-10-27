export interface User {
  id: number
  username: string
}

export interface Session {
  user: User | null
  csrfToken: string
}

export interface Question {
  id: string
  text: string
  sentAt: string
  createdAt: string
  updatedAt: string
}

export class ApiError extends Error {
  readonly status: number

  constructor(message: string, status: number) {
    super(message)
    this.status = status
  }
}

async function request(path: string, init?: RequestInit): Promise<unknown> {
  let response: Response
  try {
    response = await fetch(`/api/${path}/`, { ...init, credentials: 'same-origin' })
  } catch {
    throw new ApiError('Cannot reach your PC. Check that the app is running and both devices are on the same Wi-Fi.', 0)
  }
  const data: unknown = await response.json().catch(() => null)
  if (!response.ok) {
    const message = isRecord(data) && typeof data.error === 'string'
      ? data.error : `The local server returned an error (${response.status}).`
    throw new ApiError(message, response.status)
  }
  return data
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

function parseSession(value: unknown): Session {
  if (isRecord(value) && typeof value.csrfToken === 'string') {
    if (value.user === null) return { user: null, csrfToken: value.csrfToken }
    if (isRecord(value.user) && typeof value.user.id === 'number' && typeof value.user.username === 'string') {
      return { user: { id: value.user.id, username: value.user.username }, csrfToken: value.csrfToken }
    }
  }
  throw new ApiError('The local server returned an invalid session response.', 502)
}

export async function getSession(): Promise<Session> {
  return parseSession(await request('session'))
}

export async function signIn(username: string, password: string, csrfToken: string): Promise<Session> {
  return parseSession(await request('login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-CSRFToken': csrfToken },
    body: JSON.stringify({ username, password }),
  }))
}

export async function signOut(csrfToken: string): Promise<Session> {
  return parseSession(await request('logout', {
    method: 'POST',
    headers: { 'X-CSRFToken': csrfToken },
  }))
}

export async function getQuestions(): Promise<Question[]> {
  const data = await request('questions')
  if (isRecord(data) && Array.isArray(data.questions)) {
    const questions: Question[] = []
    for (const value of data.questions) {
      if (!isRecord(value) || typeof value.id !== 'string' || typeof value.text !== 'string'
        || typeof value.sentAt !== 'string' || typeof value.createdAt !== 'string'
        || typeof value.updatedAt !== 'string') {
        throw new ApiError('The local server returned an invalid question response.', 502)
      }
      questions.push({
        id: value.id, text: value.text, sentAt: value.sentAt,
        createdAt: value.createdAt, updatedAt: value.updatedAt,
      })
    }
    return questions
  }
  throw new ApiError('The local server returned an invalid question list.', 502)
}
