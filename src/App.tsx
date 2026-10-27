import { useState } from 'react'
import { SignInPage } from './auth/SignInPage'
import { useAuth } from './auth/useAuth'
import { Cleanup } from './Cleanup'
import './App.css'

function Library() {
  const auth = useAuth()
  const [error, setError] = useState<string | null>(null)
  const [signingOut, setSigningOut] = useState(false)
  const [cleanupDirty, setCleanupDirty] = useState(false)
  const [view, setView] = useState<'collection' | 'cleanup'>('collection')

  async function logout() {
    if (cleanupDirty && !window.confirm('Discard unsaved text changes and sign out?')) return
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
      {error && <div role="alert" className="error">{error}</div>}
      <nav className="workspace-nav" aria-label="Workspace">
        <button className={view === 'collection' ? '' : 'secondary'} aria-current={view === 'collection' ? 'page' : undefined}
          disabled={cleanupDirty} onClick={() => setView('collection')}>Collection</button>
        <button className={view === 'cleanup' ? '' : 'secondary'} aria-current={view === 'cleanup' ? 'page' : undefined}
          onClick={() => setView('cleanup')}>Cleanup</button>
      </nav>
      {cleanupDirty && <p role="status">Save or cancel your changes before switching tabs.</p>}
      <Cleanup view={view} onDirtyChange={setCleanupDirty} />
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
