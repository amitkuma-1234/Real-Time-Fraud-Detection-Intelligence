import { Menu, X } from 'lucide-react'
import { createContext, lazy, Suspense, useContext, useEffect, useState, type ReactNode } from 'react'
import { Link, Navigate, NavLink, Outlet, Route, Routes, useLocation, useNavigate } from 'react-router'
import { ApiError, api, type User } from './api'
import { ForgotPage, LoginPage, RegisterPage, ResetPage } from './pages/Auth'
import Landing from './pages/Landing'
import { ErrorNote, Logo, Spinner } from './ui'

const Dashboard = lazy(() => import('./pages/Dashboard'))
const Check = lazy(() => import('./pages/Check'))
const History = lazy(() => import('./pages/History'))
const ReportPage = lazy(() => import('./pages/Report'))
const Community = lazy(() => import('./pages/Community'))
const Settings = lazy(() => import('./pages/Settings'))
const Admin = lazy(() => import('./pages/Admin'))
const Help = lazy(() => import('./pages/Help'))

interface Auth { user: User | null; setUser: (u: User | null) => void; refresh: () => Promise<void> }
const AuthCtx = createContext<Auth>(null!)
export const useAuth = () => useContext(AuthCtx)

export default function App() {
  const [user, setUser] = useState<User | null | undefined>(undefined)
  const [error, setError] = useState('')
  const { pathname } = useLocation()
  const refresh = async () => {
    setError('')
    try { setUser(await api<User>('/me')) } catch (e) {
      if (e instanceof ApiError && e.status === 401) setUser(null)
      else setError((e as Error).message)
    }
  }
  useEffect(() => { void refresh() }, [])
  if (error) {
    const note = <ErrorNote retry={refresh}>{error}</ErrorNote>
    // Pages that need no server stay readable while it is down.
    const open = { '/': <Landing />, '/help': <Help /> }[pathname]
    return open ? <><div className="wrap py-3">{note}</div><Suspense fallback={<Spinner />}>{open}</Suspense></> : <div className="wrap py-20">{note}<p className="mt-6"><Link className="link" to="/">Start page</Link></p></div>
  }
  if (user === undefined) return <div className="wrap"><Spinner /></div>
  return (
    <AuthCtx value={{ user, setUser, refresh }}>
      <Routes>
        <Route path="/" element={user ? <Navigate to="/dashboard" replace /> : <Landing />} />
        <Route path="/login" element={<LoginPage />} /><Route path="/register" element={<RegisterPage />} />
        <Route path="/forgot" element={<ForgotPage />} /><Route path="/reset" element={<ResetPage />} />
        <Route element={<Shell />}>
          <Route path="/help" element={<Help />} />
          <Route element={<SignedIn />}>
            <Route path="/dashboard" element={<Dashboard />} /><Route path="/check" element={<Check />} /><Route path="/reports" element={<History />} />
            <Route path="/reports/:id" element={<ReportPage />} /><Route path="/community" element={<Community />} /><Route path="/settings" element={<Settings />} />
            <Route path="/admin" element={<Admin />} />
          </Route>
          <Route path="*" element={<div className="wrap py-20"><h1>Page not found</h1><p className="mt-3"><Link className="link" to="/">Go to the start page</Link></p></div>} />
        </Route>
      </Routes>
    </AuthCtx>
  )
}

function SignedIn() {
  const { user } = useAuth()
  const loc = useLocation()
  return user ? <Outlet /> : <Navigate to="/login" state={{ from: loc.pathname + loc.search }} replace />
}

const item = ({ isActive }: { isActive: boolean }) => `flex min-h-11 items-center border-b-3 px-3 font-medium no-underline ${isActive ? 'border-marker text-white' : 'border-transparent text-petrol-light hover:text-white'}`

function Shell({ children }: { children?: ReactNode }) {
  const { user, setUser } = useAuth()
  const [open, setOpen] = useState(false)
  const nav = useNavigate()
  const loc = useLocation()
  useEffect(() => { setOpen(false); window.scrollTo(0, 0) }, [loc.pathname])
  const signOut = async () => { await api('/auth/logout', { method: 'POST' }).catch(() => {}); setUser(null); nav('/') }
  return (
    <div className="flex min-h-dvh flex-col">
      <a href="#main" className="btn-marker absolute top-2 left-2 z-20 -translate-y-20 focus:translate-y-0">Skip to content</a>
      <header className="on-petrol bg-petrol">
        <div className="wrap flex flex-wrap items-center justify-between gap-x-6 py-2">
          <Link to="/" className="flex min-h-11 items-center no-underline"><Logo light /></Link>
          <button className="flex size-11 items-center justify-center text-white md:hidden" aria-expanded={open} aria-controls="nav" aria-label="Menu" onClick={() => setOpen(!open)}>{open ? <X /> : <Menu />}</button>
          <nav id="nav" aria-label="Main" className={`${open ? 'flex' : 'hidden'} w-full flex-col md:flex md:w-auto md:flex-row`}>
            {user ? <>
              <NavLink to="/check" className={item}>Check something</NavLink><NavLink to="/reports" className={item}>Reports</NavLink><NavLink to="/community" className={item}>Community</NavLink>
              {user.role !== 'user' && <NavLink to="/admin" className={item}>{user.role === 'admin' ? 'Admin' : 'Moderation'}</NavLink>}
              <NavLink to="/help" className={item}>How it works</NavLink><NavLink to="/settings" className={item}>Settings</NavLink>
              <button className="flex min-h-11 items-center border-b-3 border-transparent px-3 font-medium text-petrol-light hover:text-white" onClick={signOut}>Sign out</button>
            </> : <><NavLink to="/help" className={item}>How it works</NavLink><NavLink to="/login" className={item}>Sign in</NavLink></>}
          </nav>
        </div>
      </header>
      <main id="main" className="flex-1"><Suspense fallback={<div className="wrap"><Spinner /></div>}>{children ?? <Outlet />}</Suspense></main>
      <Footer />
    </div>
  )
}

export const Footer = () => (
  <footer className="border-t border-rule"><div className="wrap flex flex-wrap justify-between gap-x-8 gap-y-2 py-6 text-sm text-soft">
    <p>Vouchline gives an assessment, not a legal finding.</p><p><Link className="link" to="/help">How it works</Link> · <Link className="link" to="/help#privacy">Privacy</Link></p>
  </div></footer>
)
