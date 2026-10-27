import { useCallback, useEffect, useState } from 'react'
import type { ReactNode } from 'react'
import { getSession, signIn, signOut } from '../lib/api'
import type { Session } from '../lib/api'
import { AuthContext } from './authContext'

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const refresh = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      setSession(await getSession())
    } catch (reason) {
      setSession(null)
      setError(reason instanceof Error ? reason.message : 'Unable to restore your session.')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    let active = true
    void getSession().then(
      (current) => { if (active) { setSession(current); setLoading(false) } },
      (reason: unknown) => {
        if (active) {
          setError(reason instanceof Error ? reason.message : 'Unable to restore your session.')
          setLoading(false)
        }
      },
    )
    return () => { active = false }
  }, [])
  const expire = useCallback(() => {
    setSession((current) => current ? { ...current, user: null } : null)
    setError('Your session has ended. Please sign in again.')
  }, [])

  return (
    <AuthContext.Provider value={{
      session, loading, error, refresh,
      signIn: async (username, password) => {
        const current = await getSession()
        setSession(await signIn(username, password, current.csrfToken))
        setError(null)
      },
      signOut: async () => {
        // A fresh token also handles sessions changed in another tab.
        const current = await getSession()
        if (!current.user) {
          setSession(current)
          return
        }
        setSession(await signOut(current.csrfToken))
      },
      expire,
    }}>
      {children}
    </AuthContext.Provider>
  )
}