import { createContext } from 'react'
import type { Session } from '../lib/api'

export interface AuthState {
  session: Session | null
  loading: boolean
  error: string | null
  refresh: () => Promise<void>
  signIn: (username: string, password: string) => Promise<void>
  signOut: () => Promise<void>
  expire: () => void
}

export const AuthContext = createContext<AuthState | null>(null)