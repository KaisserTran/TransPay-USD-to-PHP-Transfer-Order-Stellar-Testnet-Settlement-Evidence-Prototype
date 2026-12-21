'use client'

/**
 * Sign-in / sign-up form shown in place of the composer while signed out.
 * Sign-up always creates a SENDER account; operators are created by script.
 */
import { useState } from 'react'
import { ApiError } from '@/app/_lib/api-client'

export interface AuthPanelProps {
  busy: boolean
  onLogin: (email: string, password: string) => Promise<void>
  onSignup: (email: string, password: string) => Promise<void>
}

const MIN_PASSWORD = 10

export function AuthPanel({ busy, onLogin, onSignup }: AuthPanelProps) {
  const [mode, setMode] = useState<'login' | 'signup'>('login')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState<string | null>(null)

  const ok = email.includes('@') && (mode === 'login' ? password.length > 0 : password.length >= MIN_PASSWORD)

  async function submit(e: React.FormEvent) {
    e.preventDefault()
    if (!ok || busy) return
    setError(null)
    try {
      await (mode === 'login' ? onLogin : onSignup)(email.trim(), password)
      setPassword('')
    } catch (err) {
      setError(err instanceof ApiError ? err.body.message : 'Could not reach the server. Please try again.')
    }
  }

  return (
    <form className="composer" onSubmit={submit}>
      {error ? <div className="error">{error}</div> : null}
      <div className="composer-hint">
        {mode === 'login' ? 'Sign in to start or follow a transfer.' : `Create a sender account (password at least ${MIN_PASSWORD} characters).`}
      </div>
      <div className="field-row">
        <input
          type="email"
          autoComplete="email"
          placeholder="you@example.com"
          aria-label="Email"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          disabled={busy}
        />
      </div>
      <div className="field-row">
        <input
          type="password"
          autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
          placeholder="Password"
          aria-label="Password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          disabled={busy}
        />
        <button className="btn" type="submit" disabled={!ok || busy}>
          {mode === 'login' ? 'Sign in' : 'Sign up'}
        </button>
      </div>
      <div className="field-row">
        <button
          className="btn ghost"
          type="button"
          disabled={busy}
          onClick={() => {
            setError(null)
            setMode(mode === 'login' ? 'signup' : 'login')
          }}
        >
          {mode === 'login' ? 'No account? Sign up' : 'Have an account? Sign in'}
        </button>
      </div>
    </form>
  )
}
