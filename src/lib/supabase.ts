import { createClient } from '@supabase/supabase-js'
import type { SupabaseClient } from '@supabase/supabase-js'

export type SupabaseConfig = {
  url: string
  publishableKey: string
}

export function readSupabaseConfig(
  env: Record<string, string | undefined>,
): SupabaseConfig | null {
  const url = env.VITE_SUPABASE_URL?.trim()
  const publishableKey = env.VITE_SUPABASE_PUBLISHABLE_KEY?.trim()

  if (!url && !publishableKey) {
    return null
  }
  if (!url || !publishableKey) {
    throw new Error(
      'Set both VITE_SUPABASE_URL and VITE_SUPABASE_PUBLISHABLE_KEY.',
    )
  }

  let parsedUrl: URL
  try {
    parsedUrl = new URL(url)
  } catch {
    throw new Error('VITE_SUPABASE_URL must be a valid absolute URL.')
  }

  const localHosts = new Set(['localhost', '127.0.0.1', '[::1]'])
  if (
    parsedUrl.protocol !== 'https:' &&
    !(parsedUrl.protocol === 'http:' && localHosts.has(parsedUrl.hostname))
  ) {
    throw new Error(
      'VITE_SUPABASE_URL must use HTTPS, except for a local development URL.',
    )
  }

  return {
    url: parsedUrl.toString().replace(/\/$/, ''),
    publishableKey,
  }
}

let client: SupabaseClient | null = null
let configurationError: string | null = null

try {
  const config = readSupabaseConfig(import.meta.env)
  client = config
    ? createClient(config.url, config.publishableKey, {
      auth: {
        autoRefreshToken: true,
        detectSessionInUrl: true,
        flowType: 'pkce',
        persistSession: true,
      },
    })
    : null
} catch (error: unknown) {
  configurationError =
    error instanceof Error
      ? error.message
      : 'The Supabase environment configuration is invalid.'
}

export const supabase = client
export const supabaseConfigurationError = configurationError
