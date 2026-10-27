import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom'
import { AuthProvider } from './auth/AuthProvider'
import { useAuth } from './auth/useAuth'
import { SignInPage } from './auth/SignInPage'
import { supabase, supabaseConfigurationError } from './lib/supabase'

function PrivateHome() {
  const { error, loading, session, signOut } = useAuth()

  if (loading) {
    return (
      <main className="status-page" aria-live="polite">
        <p>Restoring your private session...</p>
      </main>
    )
  }

  if (!session) {
    return <SignInPage />
  }

  return (
    <main className="home-page">
      <header className="app-header">
        <a className="wordmark" href="/" aria-label="Calder Questions home">
          <span className="wordmark-mark" aria-hidden="true">
            C
          </span>
          <span>Calder Questions</span>
        </a>
        <button className="button button-secondary" onClick={() => void signOut()}>
          Sign out
        </button>
      </header>

      <section className="welcome panel">
        <p className="eyebrow">YOUR PRIVATE LIBRARY</p>
        <h1>Your questions, together.</h1>
        <p className="welcome-copy">
          Your private sign-in is ready. The question library and conversation
          tools will take shape in the next stage.
        </p>
        <p className="signed-in-as">
          Signed in as <strong>{session.user.email ?? 'your account'}</strong>
        </p>
        {error && (
          <p className="inline-error" role="alert">
            {error}
          </p>
        )}
      </section>
    </main>
  )
}

function AuthCallback() {
  const { error, loading, session } = useAuth()

  if (loading) {
    return (
      <main className="status-page" aria-live="polite">
        <p>Completing your sign-in...</p>
      </main>
    )
  }

  if (session) {
    return <Navigate to="/" replace />
  }

  return (
    <main className="status-page">
      <section className="panel" role="alert">
        <p>{error ?? 'This sign-in link is invalid or has expired.'}</p>
        <a className="text-link" href="/">
          Request a new sign-in link
        </a>
      </section>
    </main>
  )
}

function AppRoutes() {
  return (
    <Routes>
      <Route path="/auth/callback" element={<AuthCallback />} />
      <Route path="*" element={<PrivateHome />} />
    </Routes>
  )
}

function App() {
  return (
    <BrowserRouter>
      <AuthProvider
        client={supabase}
        configurationError={supabaseConfigurationError}
      >
        <AppRoutes />
      </AuthProvider>
    </BrowserRouter>
  )
}

export default App
