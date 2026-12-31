import { useState } from 'react'
import { Navigate } from 'react-router'
import { LEVELS, api, when, type Level, type User } from '../api'
import { useAuth } from '../App'
import { ErrorNote, Page, Spinner, useAction, useLoad } from '../ui'
import { CATEGORY, type CReport } from './Community'

interface Overview { users: number; investigations: number; pending_reports: number; open_disputes: number; levels: Partial<Record<Level, number>>; database: string; integrations: { name: string; configured: boolean; purpose: string }[]; model: { version: string | null; error?: string; trained_at?: string; test?: Record<string, number> } }

function Moderation() {
  const q = useLoad<{ pending: CReport[]; disputes: { id: string; statement: string; created_at: string; report: CReport }[] }>('/moderation')
  const a = useAction(), [notes, setNotes] = useState<Record<string, string>>({})
  const act = (path: string, json: object) => void a.run(async () => { await api(path, { json }); q.reload() })
  if (q.error) return <ErrorNote retry={q.reload}>{q.error}</ErrorNote>
  if (!q.data) return <Spinner />
  return (
    <div className="space-y-10">{a.error && <ErrorNote>{a.error}</ErrorNote>}
      <section><h2>Reports to review</h2>{!q.data.pending.length && <p className="mt-3 text-soft">Nothing is waiting.</p>}<ul className="mt-3 divide-y divide-rule">{q.data.pending.map(r => <li key={r.id} className="space-y-3 py-5"><p className="font-semibold break-words">{r.target}</p><p className="text-sm text-soft">{CATEGORY[r.category]}. {when(r.created_at)}.{!!r.same_target && ` ${r.same_target} other report(s) on the same target.`}</p><p className="max-w-prose break-words whitespace-pre-wrap">{r.description}</p><input className="field max-w-prose" aria-label={`Note about ${r.target}`} placeholder="Note to the reporter (optional)" maxLength={1000} value={notes[r.id] ?? ''} onChange={e => setNotes({ ...notes, [r.id]: e.target.value })} /><div className="flex gap-2"><button className="btn" disabled={a.busy} onClick={() => act(`/moderation/reports/${r.id}`, { status: 'published', note: notes[r.id] ?? '' })}>Publish</button><button className="btn-quiet" disabled={a.busy} onClick={() => act(`/moderation/reports/${r.id}`, { status: 'rejected', note: notes[r.id] ?? '' })}>Reject</button></div></li>)}</ul></section>
      <section><h2>Disputes</h2>{!q.data.disputes.length && <p className="mt-3 text-soft">No open disputes.</p>}<ul className="mt-3 divide-y divide-rule">{q.data.disputes.map(d => <li key={d.id} className="space-y-3 py-5"><p className="font-semibold break-words">{d.report.target}</p><p className="max-w-prose text-soft">Original report: {d.report.description}</p><p className="max-w-prose whitespace-pre-wrap">{d.statement}</p><div className="flex flex-wrap gap-2"><button className="btn" disabled={a.busy} onClick={() => act(`/moderation/disputes/${d.id}`, { status: 'upheld' })}>Accept and unpublish</button><button className="btn-quiet" disabled={a.busy} onClick={() => act(`/moderation/disputes/${d.id}`, { status: 'declined' })}>Decline</button></div></li>)}</ul></section>
    </div>
  )
}

function OverviewTab() {
  const { data: o, error, reload } = useLoad<Overview>('/admin/overview')
  if (error) return <ErrorNote retry={reload}>{error}</ErrorNote>
  if (!o) return <Spinner />
  const pct = (n?: number) => (n == null ? 'unknown' : `${(n * 100).toFixed(1)}%`)
  return (
    <div className="grid gap-12 lg:grid-cols-2">
      <section><h2>Activity</h2><dl className="mt-3 divide-y divide-rule border-y border-rule">{([['Accounts', o.users], ['Checks', o.investigations], ['Reports to review', o.pending_reports], ['Open disputes', o.open_disputes], ...Object.entries(o.levels).map(([k, v]) => [LEVELS[k as Level].label, v])] as [string, number][]).map(([k, v]) => <div key={k} className="flex justify-between py-2"><dt>{k}</dt><dd className="font-semibold tabular-nums">{v}</dd></div>)}</dl></section>
      <div className="space-y-10"><section><h2>Services</h2><ul className="mt-3 divide-y divide-rule border-y border-rule"><li className="flex justify-between py-2"><span>Database</span><b className={o.database === 'ok' ? 'text-low' : 'text-critical'}>{o.database === 'ok' ? 'Working' : 'Unavailable'}</b></li>{o.integrations.map(i => <li key={i.name} className="flex justify-between gap-4 py-2"><span>{i.name}<span className="block text-sm text-soft">{i.purpose}</span></span><b className={i.configured ? 'text-low' : 'text-soft'}>{i.configured ? 'Set up' : 'Not set up'}</b></li>)}</ul></section>
        <section><h2>Text model</h2>{o.model.test ? <><p className="mt-2 text-sm break-words text-soft">{o.model.version}, trained {when(o.model.trained_at!)}</p><p className="mt-2">On held-out job ads: precision {pct(o.model.test.precision)}, recall {pct(o.model.test.recall)}, false-positive rate {pct(o.model.test.false_positive_rate)}.</p></> : <p className="mt-2 text-critical">{o.model.error}</p>}</section></div>
    </div>
  )
}

function Users() {
  const [q, setQ] = useState('')
  const { data, error, reload } = useLoad<(User & { disabled: boolean; created_at: string; investigations: number })[]>(`/admin/users?q=${encodeURIComponent(q)}`)
  const { user } = useAuth(), a = useAction()
  const patch = (id: string, json: object) => void a.run(async () => { await api(`/admin/users/${id}`, { method: 'PATCH', json }); reload() })
  return (
    <div className="space-y-4"><input type="search" className="field max-w-md" aria-label="Search by email" placeholder="Search by email" value={q} onChange={e => setQ(e.target.value)} />{(error || a.error) && <ErrorNote>{error || a.error}</ErrorNote>}
      {!data ? !error && <Spinner /> : <ul className="divide-y divide-rule border-y border-rule">{data.map(u => <li key={u.id} className="flex flex-wrap items-center justify-between gap-3 py-3"><div className="min-w-0"><p className={`font-semibold break-words ${u.disabled ? 'line-through' : ''}`}>{u.email}</p><p className="text-sm text-soft">{u.investigations} checks, joined {when(u.created_at)}</p></div>{u.id === user!.id ? <span className="text-soft">You</span> : <div className="flex gap-2"><select className="field !w-auto" aria-label={`Role of ${u.email}`} value={u.role} disabled={a.busy} onChange={e => patch(u.id, { role: e.target.value })}><option value="user">User</option><option value="moderator">Moderator</option><option value="admin">Admin</option></select><button className="btn-quiet" disabled={a.busy} onClick={() => patch(u.id, { disabled: !u.disabled })}>{u.disabled ? 'Enable' : 'Disable'}</button></div>}</li>)}</ul>}</div>
  )
}

function Audit() {
  const { data, error, reload } = useLoad<{ id: number; action: string; actor_id: string | null; detail: string; created_at: string }[]>('/admin/audit')
  if (error) return <ErrorNote retry={reload}>{error}</ErrorNote>
  if (!data) return <Spinner />
  return <ul className="divide-y divide-rule border-y border-rule text-sm">{data.map(x => <li key={x.id} className="grid gap-x-4 py-2 sm:grid-cols-[11rem_13rem_1fr]"><span className="text-soft">{when(x.created_at)}</span><b>{x.action}</b><span className="font-mono text-xs leading-6 break-all">{x.actor_id?.slice(0, 8) ?? 'system'} {x.detail}</span></li>)}</ul>
}

export default function Admin() {
  const { user } = useAuth()
  const tabs = user!.role === 'admin' ? ['Overview', 'Moderation', 'Users', 'Audit log'] : ['Moderation']
  const [tab, setTab] = useState(tabs[0])
  if (user!.role === 'user') return <Navigate to="/dashboard" replace />
  return (
    <Page title={user!.role === 'admin' ? 'Administration' : 'Moderation'}>
      {tabs.length > 1 && <div role="group" aria-label="Section" className="mb-8 flex flex-wrap gap-2">{tabs.map(t => <button key={t} aria-pressed={t === tab} onClick={() => setTab(t)} className={`min-h-11 rounded-md px-4 font-medium ${t === tab ? 'bg-petrol text-white' : 'bg-wash hover:bg-petrol-light'}`}>{t}</button>)}</div>}
      {tab === 'Overview' ? <OverviewTab /> : tab === 'Users' ? <Users /> : tab === 'Audit log' ? <Audit /> : <Moderation />}
    </Page>
  )
}
