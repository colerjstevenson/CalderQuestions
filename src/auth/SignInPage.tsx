import { useState, type FormEvent } from 'react'
import { useAuth } from './useAuth'

export function SignInPage() {
  const { error, sendSignInLink } = useAuth()
  const [email, setEmail] = useState('')
  const [sending, setSending] = useState(false)
  const [sent, setSent] = useState(false)
  const [formError, setFormError] = useState<string | null>(null)

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setSending(true)
    setSent(false)
    setFormError(null)

    try {
      await sendSignInLink(email.trim())
      setSent(true)
    } catch (sendError) {
      setFormError(
        sendError instanceof Error
          ? sendError.message
          : 'Unable to send a sign-in link. Please try again.',
      )
    } finally {
      setSending(false)
    }
  }

  return (
    <main className="sign-in-page">
      <section className="sign-in-card panel">
        <a className="wordmark sign-in-wordmark" href="/">
          <span className="wordmark-mark" aria-hidden="true">
            C
          </span>
          <span>Calder Questions</span>
        </a>
        <p className="eyebrow">A PRIVATE PLACE FOR YOUR CONVERSATIONS</p>
        <h1>Welcome back.</h1>
        <p className="sign-in-copy">
          Enter your account email and we'll send you a secure sign-in link.
        </p>

        <form onSubmit={handleSubmit}>
          <label htmlFor="email">Email address</label>
          <input
            autoComplete="email"
            autoFocus
            id="email"
            name="email"
            onChange={(event) => {
              setEmail(event.target.value)
              setSent(false)
              setFormError(null)
            }}
            placeholder="you@example.com"
            required
            type="email"
            value={email}
          />
          <button className="button button-primary" disabled={sending} type="submit">
            {sending ? 'Sending link...' : sent ? 'Send another link' : 'Email me a sign-in link'}
          </button>
        </form>

        {sent && (
          <p className="success-message" role="status">
            If this email belongs to the private account, a sign-in link is on
            its way. Check your inbox and spam folder.
          </p>
        )}
        {(formError ?? error) && (
          <p className="inline-error" role="alert">
            {formError ?? error}
          </p>
        )}
        <p className="privacy-note">
          Access is limited to the account owner. New account registration is
          disabled.
        </p>
      </section>
    </main>
  )
}
