import {
  useEffect,
  useState,
  type ReactNode,
} from 'react'
import type { Session, SupabaseClient } from '@supabase/supabase-js'
import { AuthContext } from './authContext'

function getErrorMessage(error: unknown): string {
  if (error instanceof Error) {
    return error.message
  }
  return 'An unexpected authentication error occurred.'
}

export function AuthProvider({
  children,
  client,
  configurationError,
}: {
  children: ReactNode
  client: SupabaseClient | null
  configurationError: string | null
}) {
  const [session, setSession] = useState<Session | null>(null)
  const [loading, setLoading] = useState(client !== null)
  const [error, setError] = useState<string | null>(
    client
      ? null
      : (configurationError ??
          'Supabase is not configured. See the environment setup guide.'),
  )

  useEffect(() => {
    if (!client) {
      return
    }

    let active = true
    const {
      data: { subscription },
    } = client.auth.onAuthStateChange((_event, nextSession) => {
      if (active) {
        setSession(nextSession)
        setError(null)
        setLoading(false)
      }
    })

    void client.auth
      .getSession()
      .then(({ data, error: sessionError }) => {
        if (!active) {
          return
        }
        if (sessionError) {
          setError(sessionError.message)
          setLoading(false)
          return
        }
        setSession(data.session)
        setLoading(false)
      })
      .catch((sessionError: unknown) => {
        if (active) {
          setError(getErrorMessage(sessionError))
          setLoading(false)
        }
      })

    return () => {
      active = false
      subscription.unsubscribe()
    }
  }, [client])

  async function sendSignInLink(email: string) {
    if (!client) {
      const message =
        configurationError ??
        'Supabase is not configured. See the environment setup guide.'
      setError(message)
      throw new Error(message)
    }

    setError(null)
    const { error: signInError } = await client.auth.signInWithOtp({
      email,
      options: {
        emailRedirectTo: `${window.location.origin}/auth/callback`,
        shouldCreateUser: false,
      },
    })

    if (signInError) {
      setError(signInError.message)
      throw signInError
    }
  }

  async function signOut() {
    if (!client) {
      setError('Supabase is not configured. See the environment setup guide.')
      return
    }

    try {
      const { error: signOutError } = await client.auth.signOut()
      if (signOutError) {
        setError(signOutError.message)
        return
      }
      setError(null)
    } catch (signOutError: unknown) {
      setError(getErrorMessage(signOutError))
    }
  }

  return (
    <AuthContext.Provider
      value={{ error, loading, session, sendSignInLink, signOut }}
    >
      {children}
    </AuthContext.Provider>
  )
}
