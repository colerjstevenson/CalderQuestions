import { cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import App from './App'
import { TagManager } from './TagManager'
import type { CleanupWorkspace } from './lib/api'

const { expire, signOut } = vi.hoisted(() => ({ expire: vi.fn(), signOut: vi.fn() }))
vi.mock('./auth/useAuth', () => ({
  useAuth: () => ({
    session: { user: { id: 1, username: 'owner' }, csrfToken: 'fixture-csrf' },
    expire, signOut,
  }),
}))

function fixture(): CleanupWorkspace {
  return {
    revision: 3, timezone: 'UTC', start: '', end: '', missingDays: [], multipleDays: {},
    duplicateQuestionCount: 0, exports: [], entries: [], messages: [], attachments: [],
    tags: [{ id: 't1', name: 'Books', description: 'Read together', questionCount: 2 }],
  }
}

function setup(postStatus = 200) {
  const state = fixture()
  const writes: Record<string, unknown>[] = []
  vi.stubGlobal('fetch', vi.fn(async (_url: string, init?: RequestInit) => {
    if (init?.method === 'POST') {
      const body = JSON.parse(String(init.body)) as Record<string, unknown>
      writes.push(body)
      if (postStatus !== 200) {
        return new Response(JSON.stringify({ error: 'A tag with this name already exists.' }), { status: postStatus })
      }
      state.revision++
      if (body.action === 'tag-create') {
        state.tags.push({
          id: 't2', name: String(body.name), description: String(body.description), questionCount: 0,
        })
      } else if (body.action === 'tag-update') {
        const tag = state.tags.find(item => item.id === body.id)
        if (tag) {
          tag.name = String(body.name)
          tag.description = String(body.description)
        }
      } else if (body.action === 'tag-delete') {
        state.tags = state.tags.filter(item => item.id !== body.id)
      }
    }
    return new Response(JSON.stringify(state))
  }))
  render(<TagManager />)
  return { state, writes }
}

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  expire.mockReset()
  signOut.mockReset()
})

describe('tag manager', () => {
  it('creates tags with a name and optional description using the workspace revision', async () => {
    const { writes } = setup()
    const user = userEvent.setup()
    await screen.findByRole('heading', { name: 'Manage tags' })
    await user.type(screen.getByLabelText('Tag name'), 'Travel')
    await user.type(screen.getByLabelText(/Description/), 'Places to visit')
    await user.click(screen.getByRole('button', { name: 'Create tag' }))
    expect(await screen.findByText('Tag created.')).toBeTruthy()
    expect(writes[0]).toEqual({
      action: 'tag-create', name: 'Travel', description: 'Places to visit', revision: 3,
    })
    expect(screen.getByText('Travel')).toBeTruthy()
  })

  it('opens the manager from signed-in workspace navigation', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify(fixture()))))
    render(<App />)
    const user = userEvent.setup()
    await user.click(await screen.findByRole('button', { name: 'Tags' }))
    expect(await screen.findByRole('heading', { name: 'Manage tags' })).toBeTruthy()
  })

  it('edits tag name and description', async () => {
    const { writes } = setup()
    const user = userEvent.setup()
    await screen.findByRole('heading', { name: 'Manage tags' })
    await user.click(screen.getByRole('button', { name: 'Edit' }))
    const name = screen.getAllByLabelText('Tag name')[1] as HTMLInputElement
    await user.clear(name)
    await user.type(name, 'Reading')
    const description = screen.getAllByLabelText(/Description/)[1]
    await user.clear(description)
    await user.type(description, 'Books and essays')
    await user.click(screen.getByRole('button', { name: 'Save changes' }))
    expect(await screen.findByText('Tag updated.')).toBeTruthy()
    expect(writes[0]).toEqual({
      action: 'tag-update', id: 't1', name: 'Reading', description: 'Books and essays', revision: 3,
    })
    expect(screen.getByText('Reading')).toBeTruthy()
  })

  it('confirms tag deletion and surfaces duplicate-name errors', async () => {
    const { writes } = setup()
    const user = userEvent.setup()
    const confirm = vi.fn(() => true)
    vi.stubGlobal('confirm', confirm)
    await screen.findByRole('heading', { name: 'Manage tags' })
    await user.click(screen.getByRole('button', { name: 'Delete' }))
    expect(confirm).toHaveBeenCalledWith(
      'Delete "Books" and remove it from 2 questions? The questions will remain.',
    )
    expect(writes[0]).toEqual({ action: 'tag-delete', id: 't1', revision: 3 })
    expect(await screen.findByText('Tag deleted.')).toBeTruthy()

    cleanup()
    const duplicate = setup(400)
    const secondUser = userEvent.setup()
    await screen.findByRole('heading', { name: 'Manage tags' })
    await secondUser.click(screen.getByRole('button', { name: 'Edit' }))
    const input = screen.getAllByLabelText('Tag name')[1] as HTMLInputElement
    await secondUser.clear(input)
    await secondUser.type(input, 'Travel')
    await secondUser.click(screen.getByRole('button', { name: 'Save changes' }))
    expect((await screen.findByRole('alert')).textContent).toContain('A tag with this name already exists.')
    expect(duplicate.writes).toHaveLength(1)
  })
})
