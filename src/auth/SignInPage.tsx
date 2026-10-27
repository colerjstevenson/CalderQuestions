import { useState } from 'react'
import type { SubmitEvent } from 'react'
import { useAuth } from './useAuth'

export function SignInPage() {
  const auth = useAuth()
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [pending, setPending] = useState(false)

  async function submit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault()
    if (pending) return
    setPending(true)
    setError(null)
    try {
      await auth.signIn(username.trim(), password)
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Sign-in failed. Please try again.')
    } finally {
      setPassword('')
      setPending(false)
    }
  }

  return (
    <main className="sign-in">
      <div className="brand-mark" aria-hidden="true">CQ</div>
      <p className="eyebrow">YOUR PRIVATE COLLECTION</p>
      <h1>Calder Questions</h1>
      <p className="muted">A little space for the questions that matter.</p>
      <section className="card">
        <h2>Welcome back</h2>
        <p>Sign in to your local library.</p>
        {(error || auth.error) && <p role="alert" className="error">{error || auth.error}</p>}
        <form onSubmit={submit}>
          <label htmlFor="username">Username</label>
          <input id="username" name="username" autoComplete="username" maxLength={150}
            required value={username} onChange={(event) => setUsername(event.target.value)} />
          <label htmlFor="password">Password</label>
          <input id="password" name="password" type="password" autoComplete="current-password"
            maxLength={1024} required value={password}
            onChange={(event) => setPassword(event.target.value)} />
          <button type="submit" disabled={pending}>{pending ? 'Signing in...' : 'Sign in'}</button>
        </form>
        <p className="muted small">No cloud account. Your library stays on your PC.</p>
      </section>
      <p className="muted small">First visit or forgotten password? Set up or recover your account on the PC using the README.</p>
    </main>
  )
}