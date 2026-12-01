import { useState } from 'react'

import { api, errorMessage } from '../api.ts'

export function LoginPage({ onSuccess }: { onSuccess: () => void }) {
  const [password, setPassword] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  async function submit(event: React.FormEvent) {
    event.preventDefault()
    setBusy(true)
    setError('')
    try {
      await api('/api/auth/login', { method: 'POST', json: { password } })
      onSuccess()
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <main className="login-screen">
      <form className="login-card" onSubmit={submit}>
        <div className="brand-mark" aria-hidden="true">
          G
        </div>
        <h1>博客管理端</h1>
        <p className="muted">输入管理员口令继续。</p>

        <label className="field">
          <span>口令</span>
          <input
            type="password"
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            autoFocus
            autoComplete="current-password"
            required
          />
        </label>

        {error ? (
          <p className="error-text" role="alert">
            {error === 'unauthorized' ? '口令不正确' : error}
          </p>
        ) : null}

        <button className="btn btn-primary btn-block" type="submit" disabled={busy}>
          {busy ? '登录中…' : '登录'}
        </button>

        <p className="hint">
          默认口令 <code>admin</code>，部署时请通过 <code>ADMIN_PASSWORD</code> 修改。
        </p>
      </form>
    </main>
  )
}
