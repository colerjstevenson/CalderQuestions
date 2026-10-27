import { useCallback, useEffect, useState } from 'react'
import { SignInPage } from './auth/SignInPage'
import { useAuth } from './auth/useAuth'
import { ApiError, getQuestions } from './lib/api'
import type { Question } from './lib/api'
import './App.css'

function Library() {
  const auth = useAuth()
  const [questions, setQuestions] = useState<Question[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [signingOut, setSigningOut] = useState(false)
  const expire = auth.expire

  const load = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      setQuestions(await getQuestions())
    } catch (reason) {
      if (reason instanceof ApiError && reason.status === 401) {
        expire()
      } else {
        setError(reason instanceof Error ? reason.message : 'Could not load your library.')
      }
    } finally {
      setLoading(false)
    }
  }, [expire])
  useEffect(() => {
    let active = true
    void getQuestions().then(
      (current) => { if (active) { setQuestions(current); setLoading(false) } },
      (reason: unknown) => {
        if (active) {
          if (reason instanceof ApiError && reason.status === 401) expire()
          else setError(reason instanceof Error ? reason.message : 'Could not load your library.')
          setLoading(false)
        }
      },
    )
    return () => { active = false }
  }, [expire])

  async function logout() {
    setSigningOut(true)
    setError(null)
    try {
      await auth.signOut()
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Sign-out failed. Try again.')
    } finally {
      setSigningOut(false)
    }
  }

  return (
    <main className="library">
      <header>
        <div><p className="eyebrow">LOCAL LIBRARY</p><h1>Calder Questions</h1></div>
        <button className="secondary" disabled={signingOut} onClick={() => void logout()}>
          {signingOut ? 'Signing out...' : 'Sign out'}
        </button>
      </header>
      <p className="muted">Signed in as {auth.session?.user?.username}. Only you can access your collection.</p>
      {error && <div role="alert" className="error">{error} <button onClick={() => void load()}>Retry</button></div>}
      {loading ? <p role="status">Opening your library...</p> : (
        <section className="card">
          <p className="eyebrow">FOUNDATION READY</p>
          <h2>Your private space is ready</h2>
          <p>Local sign-in and protected storage are set up. Adding questions, answers, and attachments comes in Phase B.</p>
          {questions.length === 0 ? <p className="muted">No questions yet.</p> : (
            <ul className="questions">{questions.map((question) => (
              <li key={question.id}>
                <time dateTime={question.sentAt}>{new Date(question.sentAt).toLocaleString()}</time>
                <p>{question.text || 'Attachment-only question'}</p>
              </li>
            ))}</ul>
          )}
        </section>
      )}
      <p className="muted small">Available on this PC and your trusted Wi-Fi. Keep the PC awake for phone access.</p>
    </main>
  )
}

export default function App() {
  const auth = useAuth()
  if (auth.loading) return <main className="sign-in"><p role="status">Connecting to your local library...</p></main>
  if (auth.error && !auth.session) {
    return <main className="sign-in"><h1>Calder Questions</h1><p role="alert">{auth.error}</p>
      <button onClick={() => void auth.refresh()}>Reconnect</button>
    </main>
  }
  return auth.session?.user ? <Library /> : <SignInPage />
}
