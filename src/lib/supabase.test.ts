import { describe, expect, it } from 'vitest'
import { readSupabaseConfig } from './supabase'

describe('readSupabaseConfig', () => {
  it('returns null when no Supabase environment is provided', () => {
    expect(readSupabaseConfig({})).toBeNull()
  })

  it('normalizes a valid HTTPS project URL', () => {
    expect(
      readSupabaseConfig({
        VITE_SUPABASE_URL: 'https://project.supabase.co/',
        VITE_SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_test',
      }),
    ).toEqual({
      url: 'https://project.supabase.co',
      publishableKey: 'sb_publishable_test',
    })
  })

  it('allows the local Supabase CLI URL', () => {
    expect(
      readSupabaseConfig({
        VITE_SUPABASE_URL: 'http://127.0.0.1:54321',
        VITE_SUPABASE_PUBLISHABLE_KEY: 'local-test-key',
      })?.url,
    ).toBe('http://127.0.0.1:54321')
  })

  it('rejects a partial configuration', () => {
    expect(() =>
      readSupabaseConfig({ VITE_SUPABASE_URL: 'https://project.supabase.co' }),
    ).toThrow('Set both VITE_SUPABASE_URL and VITE_SUPABASE_PUBLISHABLE_KEY.')
  })

  it('rejects insecure non-local URLs', () => {
    expect(() =>
      readSupabaseConfig({
        VITE_SUPABASE_URL: 'http://project.supabase.co',
        VITE_SUPABASE_PUBLISHABLE_KEY: 'test-key',
      }),
    ).toThrow('must use HTTPS')
  })
})
