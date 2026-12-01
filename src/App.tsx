import { useCallback, useState } from 'react'
import { SignInPage } from './auth/SignInPage'
import { useAuth } from './auth/useAuth'
import { Cleanup } from './Cleanup'
import { TagManager } from './TagManager'
import { AllVisualPngExport } from './AllVisualPngExport'
import type { VisualExportData } from './AllVisualPngExport'
import { useWorkspaceRoute } from './workspaceRoute'
import './App.css'

function Library() {
  const auth = useAuth()
  const [error, setError] = useState<string | null>(null)
  const [signingOut, setSigningOut] = useState(false)
  const [cleanupDirty, setCleanupDirty] = useState(false)
  const [detailState, setDetailState] = useState({ dirty: false, saving: false })
  const [tagState, setTagState] = useState({ dirty: false, saving: false })
  const [exportWarning, setExportWarning] = useState(false)
  const [visualExportData, setVisualExportData] = useState<VisualExportData | null>(null)
  const reportDetail = useCallback((dirty: boolean, saving: boolean) => setDetailState({ dirty, saving }), [])
  const reportTagState = useCallback((dirty: boolean, saving: boolean) => setTagState({ dirty, saving }), [])
  const routeChanged = useCallback((next: { view: string }) => {
    if (next.view !== 'tags') setTagState({ dirty: false, saving: false })
  }, [])
  const { route, navigate } = useWorkspaceRoute(() => {
    if (detailState.saving || tagState.saving || signingOut) return false
    if (exportWarning && !window.confirm('Leave batch export? Active rendering will stop and any undownloaded export file will be lost.')) return false
    return !(cleanupDirty || detailState.dirty || tagState.dirty)
      || window.confirm('Discard all unsaved changes and leave this page?')
  }, routeChanged)
  const view = route.view

  async function logout() {
    if (detailState.saving || tagState.saving) return
    if (exportWarning && !window.confirm('Sign out? Active rendering will stop and any undownloaded export file will be lost.')) return
    if ((cleanupDirty || detailState.dirty || tagState.dirty)
      && !window.confirm('Discard all unsaved changes and sign out?')) return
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
        <div className="toolbar">
          <AllVisualPngExport data={visualExportData} />
          <button className="secondary" disabled={signingOut || detailState.saving || tagState.saving} onClick={() => void logout()}>
            {signingOut ? 'Signing out...' : 'Sign out'}
          </button>
        </div>
      </header>
      <p className="muted">Signed in as {auth.session?.user?.username}. Only you can access your collection.</p>
      {error && <div role="alert" className="error">{error}</div>}
      <nav className="workspace-nav" aria-label="Workspace">
        <button className={view === 'collection' ? '' : 'secondary'} aria-current={view === 'collection' ? 'page' : undefined}
          disabled={cleanupDirty || detailState.saving || tagState.saving} onClick={() => navigate({ view: 'collection', question: '' })}>Collection</button>
        <button className={view === 'favorites' ? '' : 'secondary'} aria-current={view === 'favorites' ? 'page' : undefined}
          disabled={cleanupDirty || detailState.saving || tagState.saving} onClick={() => navigate({ view: 'favorites', question: '' })}>Favorites</button>
        <button className={view === 'stats' ? '' : 'secondary'} aria-current={view === 'stats' ? 'page' : undefined}
          disabled={cleanupDirty || detailState.saving || tagState.saving} onClick={() => navigate({ view: 'stats', question: '' })}>Stats</button>
        <button className={view === 'map' ? '' : 'secondary'} aria-current={view === 'map' ? 'page' : undefined}
          disabled={cleanupDirty || detailState.saving || tagState.saving} onClick={() => navigate({ view: 'map', question: '' })}>Question Map</button>
        <button className={view === 'cleanup' ? '' : 'secondary'} aria-current={view === 'cleanup' ? 'page' : undefined}
          disabled={detailState.saving || tagState.saving} onClick={() => navigate({ view: 'cleanup', question: '' })}>Cleanup</button>
        <button className={view === 'tags' ? '' : 'secondary'} aria-current={view === 'tags' ? 'page' : undefined}
          disabled={cleanupDirty || detailState.saving || tagState.saving}
          onClick={() => navigate({ view: 'tags', question: '' })}>Tags</button>
        <button className={view === 'export' ? '' : 'secondary'} aria-current={view === 'export' ? 'page' : undefined}
          disabled={cleanupDirty || detailState.saving || tagState.saving}
          onClick={() => navigate({ view: 'export', question: '' })}>Batch Image Export</button>
      </nav>
      {cleanupDirty && <p role="status">Save or cancel your changes before switching tabs.</p>}
      {view === 'tags' ? <TagManager onStateChange={reportTagState} />
        : <Cleanup view={view} questionId={route.question} onDirtyChange={setCleanupDirty}
          onDetailStateChange={reportDetail}
          onExportStateChange={setExportWarning}
          onVisualExportDataChange={setVisualExportData}
          onOpenQuestion={question => navigate({ view: view === 'map' ? 'map' : view === 'favorites' ? 'favorites' : 'collection', question })}
          onBack={() => navigate({ view: view === 'map' ? 'map' : view === 'favorites' ? 'favorites' : 'collection', question: '' })} />}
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
