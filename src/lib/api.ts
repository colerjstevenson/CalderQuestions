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

export interface CleanupEntry {
  id: string
  kind: 'question' | 'answer'
  parent: string
  text: string
  sentAt: string
  day: string
  excluded: boolean
  favorite: boolean
  tags: string[]
}

export interface CleanupTag {
  id: string
  name: string
  description: string
  questionCount?: number
}

export interface RawMessage {
  id: string
  sourceId: string
  namespace: string
  original: {
    text?: string | null
    timestamp?: string | null
    is_from_me?: boolean
    recovery_required?: boolean
    invalid_direction?: boolean
  }
  pairing?: { status: string; question: string }
  issues: string[]
  excluded: boolean
  entry: string
  media: { name: string; url: string }[]
}

export interface CleanupWorkspace {
  revision: number
  timezone: string
  start: string
  end: string
  missingDays: string[]
  multipleDays: Record<string, string[]>
  duplicateQuestionCount: number
  exports: string[]
  entries: CleanupEntry[]
  messages: RawMessage[]
  attachments: CleanupAttachment[]
  tags: CleanupTag[]
  recoveryCopy?: string
  replyCorrections?: { id: string; text: string; question: string; fromQuestion: string }[]
}

export interface CleanupAttachment {
  id: string
  entry: string
  source: string
  name: string
  byteSize: number | null
  url: string
}

function strings(value: unknown): value is string[] {
  return Array.isArray(value) && value.every(item => typeof item === 'string')
}

function parseWorkspace(data: unknown): CleanupWorkspace {
  if (!isRecord(data) || typeof data.revision !== 'number'
    || typeof data.timezone !== 'string' || typeof data.start !== 'string' || typeof data.end !== 'string'
    || !strings(data.missingDays) || !strings(data.exports)
    || typeof data.duplicateQuestionCount !== 'number'
    || !Number.isInteger(data.duplicateQuestionCount) || data.duplicateQuestionCount < 0
    || !isRecord(data.multipleDays) || !Object.values(data.multipleDays).every(strings)
    || !Array.isArray(data.entries) || !Array.isArray(data.messages)
    || !Array.isArray(data.attachments) || !Array.isArray(data.tags)) {
    throw new ApiError('Invalid cleanup workspace response.', 502)
  }
  const entries: CleanupEntry[] = data.entries.map((entry: unknown) => {
    if (!isRecord(entry) || typeof entry.id !== 'string'
      || (entry.kind !== 'question' && entry.kind !== 'answer')
      || typeof entry.parent !== 'string' || typeof entry.text !== 'string'
      || typeof entry.sentAt !== 'string' || typeof entry.day !== 'string'
      || typeof entry.excluded !== 'boolean' || typeof entry.favorite !== 'boolean'
      || !strings(entry.tags)) throw new ApiError('Invalid cleanup entry.', 502)
    return {
      id: entry.id, kind: entry.kind, parent: entry.parent, text: entry.text,
      sentAt: entry.sentAt, day: entry.day, excluded: entry.excluded,
      favorite: entry.favorite, tags: entry.tags,
    }
  })
  const tags = data.tags.map((tag: unknown): CleanupTag => {
    if (!isRecord(tag) || typeof tag.id !== 'string' || typeof tag.name !== 'string'
      || typeof tag.description !== 'string' || typeof tag.questionCount !== 'number'
      || !Number.isInteger(tag.questionCount) || tag.questionCount < 0) {
      throw new ApiError('Invalid question tag.', 502)
    }
    return { id: tag.id, name: tag.name, description: tag.description, questionCount: tag.questionCount }
  })
  const messages: RawMessage[] = data.messages.map((raw: unknown) => {
    if (!isRecord(raw) || typeof raw.id !== 'string' || typeof raw.sourceId !== 'string'
      || typeof raw.namespace !== 'string' || typeof raw.entry !== 'string'
      || typeof raw.excluded !== 'boolean' || !strings(raw.issues)
      || !isRecord(raw.original) || !Array.isArray(raw.media)) {
      throw new ApiError('Invalid raw message.', 502)
    }
    const original = raw.original
    if ((original.text != null && typeof original.text !== 'string')
      || (original.timestamp != null && typeof original.timestamp !== 'string')
      || (original.is_from_me !== undefined && typeof original.is_from_me !== 'boolean')
      || (original.recovery_required !== undefined && typeof original.recovery_required !== 'boolean')) {
      throw new ApiError('Invalid original message.', 502)
    }
    return {
      id: raw.id, sourceId: raw.sourceId, namespace: raw.namespace, entry: raw.entry,
      excluded: raw.excluded, issues: raw.issues,
      original: {
        text: original.text, timestamp: original.timestamp,
        is_from_me: original.is_from_me, recovery_required: original.recovery_required,
        invalid_direction: original.invalid_direction === true,
      },
      pairing: parsePairing(raw.pairing),
      media: raw.media.map((item: unknown) => {
        if (!isRecord(item) || typeof item.name !== 'string' || typeof item.url !== 'string'
          || !item.url.startsWith('/api/cleanup/media/')) throw new ApiError('Invalid media.', 502)
        return { name: item.name, url: item.url }
      }),
    }
  })
  const multipleDays: Record<string, string[]> = {}
  for (const [day, ids] of Object.entries(data.multipleDays)) {
    if (!strings(ids)) throw new ApiError('Invalid day counts.', 502)
    multipleDays[day] = ids
  }
  const attachments = data.attachments.map((item: unknown): CleanupAttachment => {
    if (!isRecord(item) || typeof item.id !== 'string' || typeof item.entry !== 'string'
      || typeof item.source !== 'string' || typeof item.name !== 'string'
      || typeof item.url !== 'string' || !item.url.startsWith('/api/cleanup/attachments/')
      || (item.byteSize !== null && (typeof item.byteSize !== 'number'
        || !Number.isSafeInteger(item.byteSize) || item.byteSize < 0))) {
      throw new ApiError('Invalid cleanup attachment.', 502)
    }
    return {
      id: item.id, entry: item.entry, source: item.source,
      name: item.name, url: item.url, byteSize: item.byteSize,
    }
  })
  return {
    revision: data.revision, timezone: data.timezone, start: data.start, end: data.end,
    missingDays: data.missingDays, exports: data.exports,
    duplicateQuestionCount: data.duplicateQuestionCount, multipleDays, entries, messages, attachments, tags,
    recoveryCopy: typeof data.recoveryCopy === 'string' ? data.recoveryCopy : undefined,
    replyCorrections: parseCorrections(data.replyCorrections),
  }
}

function parsePairing(value: unknown): RawMessage['pairing'] {
  if (value === undefined) return undefined
  if (!isRecord(value) || typeof value.status !== 'string' || typeof value.question !== 'string') {
    throw new ApiError('Invalid reply pairing.', 502)
  }
  return { status: value.status, question: value.question }
}

function parseCorrections(value: unknown): NonNullable<CleanupWorkspace['replyCorrections']> {
  if (value === undefined) return []
  if (!Array.isArray(value)) throw new ApiError('Invalid reply corrections.', 502)
  return value.map((item: unknown) => {
    if (!isRecord(item) || typeof item.id !== 'string' || typeof item.text !== 'string'
      || typeof item.question !== 'string' || typeof item.fromQuestion !== 'string') {
      throw new ApiError('Invalid reply correction.', 502)
    }
    return { id: item.id, text: item.text, question: item.question, fromQuestion: item.fromQuestion }
  })
}

export async function getCleanup(): Promise<CleanupWorkspace> {
  return parseWorkspace(await request('cleanup'))
}

export async function saveCleanup(
  revision: number, csrfToken: string, changes: Record<string, unknown>,
): Promise<CleanupWorkspace> {
  return parseWorkspace(await request('cleanup', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-CSRFToken': csrfToken },
    body: JSON.stringify({ ...changes, revision }),
  }))
}

export function uploadCleanup(
  revision: number, csrfToken: string, files: File[], entry: string,
  onProgress: (progress: number) => void,
  newEntry?: Pick<CleanupEntry, 'kind' | 'parent' | 'text' | 'day' | 'sentAt'>,
): Promise<CleanupWorkspace> {
  const body = new FormData()
  body.append('revision', String(revision))
  body.append('entry', entry)
  if (newEntry) body.append('newEntry', JSON.stringify(newEntry))
  for (const file of files) body.append('files', file)
  return sendCleanupMultipart('upload', csrfToken, body, onProgress)
}

export type TagSelection = { id: string } | { name: string }
export interface QuestionChanges {
  id: string
  revision: number
  entries: Pick<CleanupEntry, 'id' | 'text' | 'day' | 'sentAt' | 'excluded' | 'parent'>[]
  newAnswers: { id: string; text: string; day: string; sentAt: string }[]
  attachments: { id: string; entry: string }[]
  uploads: string[]
  favorite: boolean
  tags: TagSelection[]
}

export function saveQuestion(
  changes: QuestionChanges, csrfToken: string, files: File[],
  onProgress: (progress: number) => void,
): Promise<CleanupWorkspace> {
  const body = new FormData()
  body.append('changes', JSON.stringify(changes))
  for (const file of files) body.append('files', file)
  return sendCleanupMultipart('question-save', csrfToken, body, onProgress)
}

function sendCleanupMultipart(
  path: string, csrfToken: string, body: FormData, onProgress: (progress: number) => void,
): Promise<CleanupWorkspace> {
  return new Promise((resolve, reject) => {
    const operation = path === 'question-save' ? 'Save' : 'Upload'
    const xhr = new XMLHttpRequest()
    xhr.open('POST', `/api/cleanup/${path}/`)
    xhr.withCredentials = true
    xhr.setRequestHeader('X-CSRFToken', csrfToken)
    xhr.upload.onprogress = event => {
      if (event.lengthComputable) onProgress(Math.round(event.loaded / event.total * 100))
    }
    xhr.onerror = () => reject(new ApiError(`${operation} connection lost. Reload to check whether changes were saved before retrying.`, 0))
    xhr.onabort = () => reject(new ApiError(`${operation} interrupted. Reload to check saved changes before retrying.`, 0))
    xhr.onload = () => {
      let data: unknown
      try { data = JSON.parse(xhr.responseText) }
      catch {
        reject(new ApiError(`${operation} failed (${xhr.status}). Check server limits and free disk space.`, xhr.status))
        return
      }
      if (xhr.status < 200 || xhr.status >= 300) {
        reject(new ApiError(isRecord(data) && typeof data.error === 'string'
          ? data.error : `${operation} failed (${xhr.status}). Check server limits and free disk space.`, xhr.status))
        return
      }
      try { resolve(parseWorkspace(data)) }
      catch (reason) { reject(reason) }
    }
    xhr.send(body)
  })
}
