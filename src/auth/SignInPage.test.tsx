import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { SignInPage } from './SignInPage'
import { AuthContext, type AuthContextValue } from './authContext'

afterEach(cleanup)

function renderSignIn(sendSignInLink: AuthContextValue['sendSignInLink']) {
  const value: AuthContextValue = {
    error: null,
    loading: false,
    session: null,
    sendSignInLink,
    signOut: async () => {},
  }

  return render(
    <AuthContext.Provider value={value}>
      <SignInPage />
    </AuthContext.Provider>,
  )
}

describe('SignInPage', () => {
  it('sends an email link and offers a resend', async () => {
    const sendSignInLink = vi.fn(async (_email: string) => {})
    renderSignIn(sendSignInLink)

    fireEvent.change(screen.getByLabelText('Email address'), {
      target: { value: 'owner@example.com' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Email me a sign-in link' }))

    expect((await screen.findByRole('status')).textContent).toContain(
      'a sign-in link is on its way',
    )
    expect(sendSignInLink).toHaveBeenCalledWith('owner@example.com')
    expect(
      screen.getByRole('button', { name: 'Send another link' }),
    ).toBeTruthy()
  })

  it('shows an explicit error when delivery fails', async () => {
    const sendSignInLink = vi.fn(async (_email: string) => {
      throw new Error('Email delivery is unavailable.')
    })
    renderSignIn(sendSignInLink)

    fireEvent.change(screen.getByLabelText('Email address'), {
      target: { value: 'owner@example.com' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Email me a sign-in link' }))

    expect((await screen.findByRole('alert')).textContent).toContain(
      'Email delivery is unavailable.',
    )
  })
})
