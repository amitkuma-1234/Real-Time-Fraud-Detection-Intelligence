import { useState, type ReactNode } from 'react'
import { Link, Navigate, useLocation, useNavigate } from 'react-router'
import { api } from '../api'
import { useAuth } from '../App'
import { ErrorNote, Field, Logo, useAction, useTitle } from '../ui'

const Frame = ({ title, children, foot }: { title: string; children: ReactNode; foot?: ReactNode }) => {
  useTitle(title)
  return (
    <div className="grid min-h-dvh lg:grid-cols-[2fr_3fr]">
      <aside className="on-petrol flex flex-col justify-between gap-6 bg-petrol p-6 text-white sm:p-10"><Link to="/" className="no-underline"><Logo light /></Link><p className="hidden max-w-[20ch] text-3xl leading-tight font-bold lg:block" style={{ fontStretch: '88%' }}>No genuine employer asks you to <mark>pay for a job</mark>.</p><span /></aside>
      <main className="flex items-start justify-center px-4 py-10 sm:items-center"><div className="w-full max-w-md"><h1>{title}</h1><div className="mt-6">{children}</div>{foot && <p className="mt-6 text-soft">{foot}</p>}</div></main>
    </div>
  )
}

function useDone() {
  const { refresh } = useAuth()
  const nav = useNavigate()
  const from = (useLocation().state as { from?: string } | null)?.from
  return async (fallback: string) => { await refresh(); nav(from ?? fallback, { replace: true }) }
}

export function LoginPage() {
  const { user } = useAuth()
  const [email, setEmail] = useState(''), [password, setPassword] = useState('')
  const a = useAction(), done = useDone(), loc = useLocation()
  if (user && !a.busy) return <Navigate to={(loc.state as { from?: string } | null)?.from ?? '/dashboard'} replace />
  return (
    <Frame title="Sign in" foot={<>New here? <Link className="link" to="/register" state={loc.state}>Create an account</Link></>}>
      <form className="space-y-4" onSubmit={a.submit(async () => { await api('/auth/login', { json: { email, password } }); await done('/dashboard') })}>
        {a.error && <ErrorNote>{a.error}</ErrorNote>}
        <Field label="Email" type="email" autoComplete="email" required value={email} onChange={e => setEmail(e.target.value)} />
        <Field label="Password" type="password" autoComplete="current-password" required value={password} onChange={e => setPassword(e.target.value)} />
        <button className="btn w-full" disabled={a.busy}>{a.busy ? 'Signing in…' : 'Sign in'}</button>
        <Link className="link inline-block" to="/forgot">Forgot your password?</Link>
      </form>
    </Frame>
  )
}

export function RegisterPage() {
  const { user } = useAuth()
  const [f, set] = useState({ name: '', email: '', password: '' })
  const a = useAction(), done = useDone(), loc = useLocation()
  if (user && !a.busy) return <Navigate to="/check" replace />
  return (
    <Frame title="Create your account" foot={<>Already registered? <Link className="link" to="/login" state={loc.state}>Sign in</Link></>}>
      <form className="space-y-4" onSubmit={a.submit(async () => { await api('/auth/register', { json: f }); await done('/check') })}>
        {a.error && <ErrorNote>{a.error}</ErrorNote>}
        <Field label="Name (optional)" autoComplete="name" maxLength={120} value={f.name} onChange={e => set({ ...f, name: e.target.value })} />
        <Field label="Email" type="email" autoComplete="email" required value={f.email} onChange={e => set({ ...f, email: e.target.value })} />
        <Field label="Password" type="password" autoComplete="new-password" required minLength={10} hint="At least 10 characters." value={f.password} onChange={e => set({ ...f, password: e.target.value })} />
        <button className="btn w-full" disabled={a.busy}>{a.busy ? 'Creating…' : 'Create account'}</button>
        <p className="text-sm text-soft">See <Link className="link" to="/help#privacy">what we store and what leaves this service</Link>.</p>
      </form>
    </Frame>
  )
}

export function ForgotPage() {
  const [email, setEmail] = useState(''), [msg, setMsg] = useState('')
  const a = useAction()
  return (
    <Frame title="Reset your password" foot={<Link className="link" to="/login">Back to sign in</Link>}>
      {msg ? <p role="status">{msg}</p> : <form className="space-y-4" onSubmit={a.submit(async () => setMsg((await api<{ message: string }>('/auth/forgot', { json: { email } })).message))}>
        {a.error && <ErrorNote>{a.error}</ErrorNote>}
        <Field label="Email" type="email" autoComplete="email" required value={email} onChange={e => setEmail(e.target.value)} /><button className="btn w-full" disabled={a.busy}>Send a reset link</button>
      </form>}
    </Frame>
  )
}

export function ResetPage() {
  const [token] = useState(() => window.location.hash.slice(1))
  const [password, setPassword] = useState(''), [ok, setOk] = useState(false)
  const a = useAction()
  return (
    <Frame title="Choose a new password" foot={<Link className="link" to="/login">Go to sign in</Link>}>
      {!token ? <ErrorNote>This link is incomplete. Ask for a new one.</ErrorNote> : ok ? <p role="status">Your password is changed. You can sign in now.</p> : <form className="space-y-4" onSubmit={a.submit(async () => { await api('/auth/reset', { json: { token, password } }); setOk(true) })}>
        {a.error && <ErrorNote>{a.error}</ErrorNote>}
        <Field label="New password" type="password" autoComplete="new-password" required minLength={10} hint="At least 10 characters." value={password} onChange={e => setPassword(e.target.value)} /><button className="btn w-full" disabled={a.busy}>Save password</button>
      </form>}
    </Frame>
  )
}
