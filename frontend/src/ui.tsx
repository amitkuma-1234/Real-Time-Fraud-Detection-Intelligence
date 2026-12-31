import { AlertTriangle, LoaderCircle } from 'lucide-react'
import { useCallback, useEffect, useId, useState, type FormEvent, type InputHTMLAttributes, type ReactNode } from 'react'
import { ApiError, LEVELS, RejectedFile, api, type Level } from './api'

export function Logo({ light = false }: { light?: boolean }) {
  return (
    <span className={`inline-flex items-center gap-2 text-xl font-bold tracking-tight ${light ? 'text-white' : 'text-petrol'}`} style={{ fontStretch: '88%' }}>
      <svg viewBox="0 0 34 24" className="h-6" aria-hidden="true" fill="none" strokeWidth="4" strokeLinecap="round" strokeLinejoin="round">
        <path d="M3 5l8 15 7.5-15H31" stroke="currentColor" /><path d="M19.5 18.5H31" stroke={light ? '#ffe04a' : '#d9a900'} />
      </svg>
      Vouchline
    </span>
  )
}

export const Spinner = ({ label = 'Loading' }: { label?: string }) => (
  <p role="status" className="flex items-center gap-2 py-10 text-soft"><LoaderCircle className="size-5 animate-spin" aria-hidden />{label}…</p>
)

export const ErrorNote = ({ children, retry }: { children: ReactNode; retry?: () => void }) => (
  <div role="alert" className="flex flex-wrap items-center gap-3 rounded-md border border-critical bg-[#fdf1ef] px-4 py-3 text-critical">
    <AlertTriangle className="size-5 shrink-0" aria-hidden /><span className="min-w-0 flex-1">{children}</span>
    {retry && <button className="btn-quiet" onClick={retry}>Try again</button>}
  </div>
)

export const Empty = ({ title, children }: { title: string; children: ReactNode }) => (
  <div className="rounded-lg bg-wash px-6 py-12"><h2>{title}</h2><div className="mt-2 max-w-prose text-soft">{children}</div></div>
)

export function LevelTag({ level, score }: { level: Level; score?: number | null }) {
  const l = LEVELS[level]
  return <span className={`inline-flex items-center gap-2 font-semibold whitespace-nowrap ${l.color}`}><i className={`shrink-0 rounded-full ${l.bg}`} style={{ width: 10, height: 10 }} aria-hidden />{l.label}{score != null && <span className="font-normal tabular-nums">{score}</span>}</span>
}

export function Field({ label, hint, ...p }: { label: string; hint?: string } & InputHTMLAttributes<HTMLInputElement>) {
  const id = useId()
  return (
    <div>
      <label htmlFor={id} className="mb-1 block font-medium">{label}</label>
      <input id={id} className="field" aria-describedby={hint ? `${id}h` : undefined} {...p} />
      {hint && <p id={`${id}h`} className="mt-1 text-sm text-soft">{hint}</p>}
    </div>
  )
}

export function useLoad<T>(path: string) {
  const [data, setData] = useState<T | null>(null)
  const [error, setError] = useState('')
  const [tick, setTick] = useState(0)
  useEffect(() => {
    const c = new AbortController()
    setError('')
    api<T>(path, { signal: c.signal }).then(setData).catch(e => { if (!c.signal.aborted) setError(e.message) })
    return () => c.abort()
  }, [path, tick])
  return { data, error, reload: useCallback(() => setTick(t => t + 1), []), setData }
}

/** Runs one async action at a time and exposes its busy and error state. */
export function useAction() {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const run = async (fn: () => Promise<unknown>) => {
    setBusy(true); setError('')
    try { await fn(); return true } catch (e) { setError(e instanceof ApiError || e instanceof RejectedFile ? e.message : 'Something went wrong. Please try again.'); return false } finally { setBusy(false) }
  }
  return { busy, error, run, submit: (fn: () => Promise<unknown>) => (e: FormEvent) => { e.preventDefault(); void run(fn) } }
}

export function useTitle(t: string) {
  useEffect(() => { document.title = `${t} – Vouchline` }, [t])
}

export const Page = ({ title, intro, actions, children }: { title: string; intro?: ReactNode; actions?: ReactNode; children: ReactNode }) => {
  useTitle(title)
  return (
    <div className="wrap py-8 sm:py-12">
      <div className="mb-8 flex flex-wrap items-end justify-between gap-4"><div className="min-w-0"><h1>{title}</h1>{intro && <p className="mt-2 max-w-prose text-soft">{intro}</p>}</div>{actions}</div>
      {children}
    </div>
  )
}
