import { cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import App from '../App'
import { AuthProvider } from './AuthProvider'

const user = { id: 1, username: 'owner' }
const anonymous = { user: null, csrfToken: 'anonymous-token' }
const signedIn = { user, csrfToken: 'rotated-token' }
const workspace = {
  revision: 0, timezone: 'America/Toronto', start: '', end: '',
  missingDays: [], multipleDays: {}, duplicateQuestionCount: 0,
  exports: [], entries: [], messages: [], attachments: [], tags: [],
}

function response(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } })
}

function setup(handler: (url: string, init?: RequestInit) => Response) {
  const fetchMock = vi.fn(async (url: string | URL | Request, init?: RequestInit) => handler(String(url), init))
  vi.stubGlobal('fetch', fetchMock)
  render(<AuthProvider><App /></AuthProvider>)
  return fetchMock
}

afterEach(() => { cleanup(); vi.unstubAllGlobals(); window.history.replaceState(null, '', '/') })

describe('local sign-in', () => {
  it('supports direct Stats routes and preserves collection search across Stats navigation and browser history', async () => {
    window.history.replaceState(null, '', '/#stats')
    setup((url) => response(url === '/api/cleanup/' ? workspace : signedIn))
    const actions = userEvent.setup()
    await screen.findByRole('heading', { name: 'Collection stats' })
    expect(screen.getByRole('button', { name: 'Stats' }).getAttribute('aria-current')).toBe('page')
    await actions.click(screen.getByRole('button', { name: 'Collection' }))
    const search = screen.getByLabelText('Search collection')
    await actions.type(search, 'preserved')
    await actions.click(screen.getByRole('button', { name: 'Stats' }))
    window.history.back()
    await screen.findByRole('heading', { name: 'Your collection' })
    expect((screen.getByLabelText('Search collection') as HTMLInputElement).value).toBe('preserved')
    window.history.forward()
    await screen.findByRole('heading', { name: 'Collection stats' })
  })

  it('signs in with CSRF, clears the password, restores the library and signs out', async () => {
    let active = false
    const fetchMock = setup((url) => {
      if (url === '/api/login/') { active = true; return response(signedIn) }
      if (url === '/api/logout/') { active = false; return response(anonymous) }
      if (url === '/api/cleanup/') return response(workspace)
      return response(active ? signedIn : anonymous)
    })
    const actions = userEvent.setup()
    await screen.findByRole('heading', { name: 'Welcome back' })
    await actions.type(screen.getByLabelText('Username'), 'owner')
    await actions.type(screen.getByLabelText('Password'), 'fixture-password')
    await actions.click(screen.getByRole('button', { name: 'Sign in' }))
    await screen.findByRole('heading', { name: 'Your collection' })
    expect(fetchMock).toHaveBeenCalledWith('/api/login/', expect.objectContaining({
      method: 'POST',
      headers: expect.objectContaining({ 'X-CSRFToken': 'anonymous-token' }),
      body: JSON.stringify({ username: 'owner', password: 'fixture-password' }),
    }))
    await actions.click(screen.getByRole('button', { name: 'Sign out' }))
    await screen.findByRole('heading', { name: 'Welcome back' })
    expect((screen.getByLabelText('Password') as HTMLInputElement).value).toBe('')
  })

  it('restores an existing session without showing the sign-in form', async () => {
    setup((url) => response(url === '/api/cleanup/' ? workspace : signedIn))
    await screen.findByRole('heading', { name: 'Your collection' })
    expect(screen.queryByLabelText('Password')).toBeNull()
  })

  it('opens cleanup separately and protects unsaved edits when switching tabs', async () => {
    setup((url) => response(url === '/api/cleanup/' ? workspace : signedIn))
    const actions = userEvent.setup()
    await screen.findByRole('heading', { name: 'Your collection' })
    await actions.click(screen.getByRole('button', { name: 'Cleanup' }))
    await screen.findByRole('heading', { name: 'Questions' })
    await actions.click(screen.getByRole('button', { name: '+ Add question' }))
    expect((screen.getByRole('button', { name: 'Collection' }) as HTMLButtonElement).disabled).toBe(true)
    expect((screen.getByRole('button', { name: 'Stats' }) as HTMLButtonElement).disabled).toBe(true)
    await actions.type(screen.getByLabelText('Cleaned text'), 'Unsaved question')
    vi.spyOn(window, 'confirm').mockReturnValue(true)
    await actions.click(screen.getByRole('button', { name: 'Cancel' }))
    vi.restoreAllMocks()
    await actions.click(screen.getByRole('button', { name: 'Collection' }))
    await screen.findByRole('heading', { name: 'Your collection' })
  })

  it('shows invalid credentials and throttling errors without losing the username', async () => {
    setup((url) => url === '/api/login/'
      ? response({ error: 'Too many sign-in attempts. Try again in 15 minutes.' }, 429)
      : response(anonymous))
    const actions = userEvent.setup()
    await screen.findByLabelText('Username')
    await actions.type(screen.getByLabelText('Username'), 'owner')
    await actions.type(screen.getByLabelText('Password'), 'wrong')
    await actions.click(screen.getByRole('button', { name: 'Sign in' }))
    expect((await screen.findByRole('alert')).textContent).toContain('Too many sign-in attempts')
    expect((screen.getByLabelText('Username') as HTMLInputElement).value).toBe('owner')
    expect((screen.getByLabelText('Password') as HTMLInputElement).value).toBe('')
  })

  it('returns to sign-in when the protected session expires', async () => {
    setup((url) => url === '/api/cleanup/'
      ? response({ error: 'Your session has ended.' }, 401) : response(signedIn))
    await screen.findByRole('heading', { name: 'Welcome back' })
    expect(screen.getByRole('alert').textContent).toContain('session has ended')
  })

  it('shows an offline error and offers reconnect instead of silently appearing signed out', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('network failure')))
    render(<AuthProvider><App /></AuthProvider>)
    expect((await screen.findByRole('alert')).textContent).toContain('Cannot reach your PC')
    expect(screen.getByRole('button', { name: 'Reconnect' })).toBeDefined()
  })

  it('does not claim sign-out succeeded when the server cannot be reached', async () => {
    setup((url) => {
      if (url === '/api/cleanup/') return response(workspace)
      if (url === '/api/logout/') return response({ error: 'Sign-out failed.' }, 500)
      return response(signedIn)
    })
    await screen.findByRole('heading', { name: 'Your collection' })
    await userEvent.setup().click(screen.getByRole('button', { name: 'Sign out' }))
    await waitFor(() => expect(screen.getByRole('alert').textContent).toContain('Sign-out failed'))
    expect(screen.queryByLabelText('Password')).toBeNull()
  })
})